"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  formatMoney,
  reportCsvFilename,
  reportsForPermissions,
  resolveReportPeriod,
  toCsv,
  type ReportCell,
  type ReportColumn,
  type ReportKind,
  type ReportQuery,
  type ReportResult,
} from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { cn } from "@blackbox/ui/lib/utils";
import { useNotifyError } from "@blackbox/ui/notify";
import { useAuth } from "@/components/auth-provider";
import { ReportPeriodPicker, type ReportDates } from "@/components/report-period-picker";
import { downloadTextFile } from "@/lib/download-file";
import { getStoreReport, getStoreReportFilters } from "@/lib/store-reports";

const FILTER_SELECT_CLASS =
  "border-input bg-card h-9 rounded-xl border px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

function formatCell(value: ReportCell, type: ReportColumn["type"]): string {
  if (value == null || value === "") return "—";
  if (typeof value === "string") return value;
  if (type === "money") return formatMoney(value);
  if (type === "percent") return `${value}%`;
  return value.toLocaleString();
}

function formatDates(result: ReportResult): string {
  if (!result.dateFrom) return "As of now";
  return result.dateFrom === result.dateTo ? result.dateFrom : `${result.dateFrom} to ${result.dateTo}`;
}

function ReportsPageInner() {
  const { user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const defs = useMemo(() => reportsForPermissions(user?.permissions ?? []), [user?.permissions]);
  const requested = params.get("kind") as ReportKind | null;
  const kind: ReportKind | undefined = defs.find((d) => d.kind === requested)?.kind ?? defs[0]?.kind;
  const def = defs.find((d) => d.kind === kind);

  const [dates, setDates] = useState<ReportDates>(() => resolveReportPeriod("today"));
  const [sort, setSort] = useState<"high" | "low">("high");
  const [groupBy, setGroupBy] = useState<"hour" | "day">("hour");
  const [days, setDays] = useState<30 | 60 | 90>(30);
  const [productId, setProductId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [cashierId, setCashierId] = useState("");
  const [entryType, setEntryType] = useState<"" | "return" | "discount">("");
  const [stockStatus, setStockStatus] = useState<"" | "low" | "out">("");
  const [lossReason, setLossReason] = useState<"" | "lost" | "stolen">("");
  const [vendorId, setVendorId] = useState("");
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [cashiers, setCashiers] = useState<{ id: string; name: string }[]>([]);
  const [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);

  const selectKind = (next: ReportKind) => {
    setProductId("");
    setCategoryId("");
    setCashierId("");
    setEntryType("");
    setStockStatus("");
    setLossReason("");
    setVendorId("");
    router.replace(`/app/reports?kind=${next}`);
  };

  useEffect(() => {
    let cancelled = false;
    void getStoreReportFilters()
      .then((filters) => {
        if (cancelled) return;
        setProducts(filters.products);
        setCategories(filters.categories);
        setCashiers(filters.cashiers);
        setVendors(filters.vendors);
      })
      .catch(() => {
        if (cancelled) return;
        setProducts([]);
        setCategories([]);
        setCashiers([]);
        setVendors([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!kind) return;
    const query: ReportQuery = {
      kind,
      ...dates,
      sort,
      groupBy,
      days,
      productId:
        kind === "sales-by-product" ||
        kind === "profit" ||
        kind === "stock-value" ||
        kind === "low-stock" ||
        kind === "stock-movement" ||
        kind === "loss-stolen" ||
        kind === "purchases-by-vendor"
          ? productId
          : "",
      categoryId: kind === "sales-by-category" ? categoryId : "",
      cashierId:
        kind === "sales-by-cashier" || kind === "returns-discounts" || kind === "till-closing" ? cashierId : "",
      vendorId: kind === "purchases-by-vendor" ? vendorId : "",
      entryType: kind === "returns-discounts" && entryType ? entryType : undefined,
      stockStatus: kind === "low-stock" && stockStatus ? stockStatus : undefined,
      lossReason: kind === "loss-stolen" && lossReason ? lossReason : undefined,
    };
    let cancelled = false;
    setLoading(true);
    setError(null);
    void getStoreReport(query)
      .then((data) => !cancelled && setResult(data))
      .catch((err: unknown) => {
        if (cancelled) return;
        setResult(null);
        setError(err instanceof Error ? err.message : "Could not load report");
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [kind, dates, sort, groupBy, days, productId, categoryId, cashierId, vendorId, entryType, stockStatus, lossReason]);

  async function downloadCsv() {
    if (!result || result.rows.length === 0) return;
    await downloadTextFile(reportCsvFilename(result), toCsv(result.columns, result.rows, result.totals));
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === "e") {
        event.preventDefault();
        void downloadCsv();
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const el = event.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (document.querySelector("[role=dialog]")) return;
      const digit = Number(event.key);
      if (digit >= 1 && digit <= 9 && defs[digit - 1]) {
        event.preventDefault();
        selectKind(defs[digit - 1]!.kind);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (!def) {
    return <p className="text-muted-foreground p-6 text-sm">No reports for your role.</p>;
  }

  const groups = [...new Set(defs.map((d) => d.group))];

  return (
    <div className="flex min-h-0 w-full flex-col gap-4 lg:flex-row">
      <nav aria-label="Reports" className="flex shrink-0 flex-col gap-3 lg:w-56">
        {groups.map((group) => (
          <div key={group} className="space-y-1">
            <h2 className="text-muted-foreground px-2 text-xs font-semibold uppercase">{group}</h2>
            <div className="flex flex-wrap gap-1 lg:flex-col">
              {defs
                .filter((d) => d.group === group)
                .map((d) => {
                  const n = defs.indexOf(d) + 1;
                  return (
                    <button
                      key={d.kind}
                      type="button"
                      aria-current={d.kind === kind ? "page" : undefined}
                      onClick={() => selectKind(d.kind)}
                      className={cn(
                        "flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        d.kind === kind ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                      )}
                    >
                      {n <= 9 ? (
                        <kbd className="bg-background/20 w-5 rounded text-center text-xs">{n}</kbd>
                      ) : (
                        <span className="w-5" />
                      )}
                      {d.label}
                    </button>
                  );
                })}
            </div>
          </div>
        ))}
      </nav>

      <section className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{def.label}</h1>
            {result && result.kind === def.kind ? (
              <p className="text-muted-foreground text-sm">{formatDates(result)}</p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!result || result.rows.length === 0}
            onClick={() => void downloadCsv()}
            title="Download CSV (Ctrl+E)"
          >
            Download CSV <kbd className="ml-1 text-[10px] opacity-60">Ctrl+E</kbd>
          </Button>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {def.period ? <ReportPeriodPicker value={dates} onChange={setDates} /> : null}
          {def.kind === "sales-by-product" ||
          def.kind === "profit" ||
          def.kind === "stock-value" ||
          def.kind === "low-stock" ||
          def.kind === "stock-movement" ||
          def.kind === "loss-stolen" ||
          def.kind === "purchases-by-vendor" ? (
            <select className={FILTER_SELECT_CLASS} value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">All products</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ) : null}
          {def.kind === "low-stock" ? (
            <select
              className={FILTER_SELECT_CLASS}
              value={stockStatus}
              onChange={(e) => setStockStatus(e.target.value as "" | "low" | "out")}
            >
              <option value="">All</option>
              <option value="low">Low</option>
              <option value="out">Out of stock</option>
            </select>
          ) : null}
          {def.kind === "loss-stolen" ? (
            <select
              className={FILTER_SELECT_CLASS}
              value={lossReason}
              onChange={(e) => setLossReason(e.target.value as "" | "lost" | "stolen")}
            >
              <option value="">All</option>
              <option value="lost">Loss</option>
              <option value="stolen">Stolen</option>
            </select>
          ) : null}
          {def.kind === "purchases-by-vendor" ? (
            <select className={FILTER_SELECT_CLASS} value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              <option value="">All vendors</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          ) : null}
          {def.kind === "sales-by-product" ? (
            <select className={FILTER_SELECT_CLASS} value={sort} onChange={(e) => setSort(e.target.value as "high" | "low")}>
              <option value="high">Highest first</option>
              <option value="low">Lowest first</option>
            </select>
          ) : null}
          {def.kind === "sales-by-category" ? (
            <select className={FILTER_SELECT_CLASS} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value="__none__">No category</option>
            </select>
          ) : null}
          {def.kind === "sales-by-cashier" || def.kind === "returns-discounts" || def.kind === "till-closing" ? (
            <select className={FILTER_SELECT_CLASS} value={cashierId} onChange={(e) => setCashierId(e.target.value)}>
              <option value="">All cashiers</option>
              {cashiers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : null}
          {def.kind === "returns-discounts" ? (
            <select
              className={FILTER_SELECT_CLASS}
              value={entryType}
              onChange={(e) => setEntryType(e.target.value as "" | "return" | "discount")}
            >
              <option value="">All</option>
              <option value="return">Returns</option>
              <option value="discount">Discounts</option>
            </select>
          ) : null}
          {def.kind === "sales-by-time" ? (
            <select className={FILTER_SELECT_CLASS} value={groupBy} onChange={(e) => setGroupBy(e.target.value as "hour" | "day")}>
              <option value="hour">By hour</option>
              <option value="day">By day</option>
            </select>
          ) : null}
          {def.kind === "slow-moving" ? (
            <select className={FILTER_SELECT_CLASS} value={days} onChange={(e) => setDays(Number(e.target.value) as 30 | 60 | 90)}>
              <option value={30}>No sale in 30 days</option>
              <option value={60}>No sale in 60 days</option>
              <option value={90}>No sale in 90 days</option>
            </select>
          ) : null}
        </div>

        {loading && !result ? <p className="text-muted-foreground text-sm">Loading…</p> : null}
        {error ? <p className="text-destructive text-sm">{error}</p> : null}

        {result && result.kind === def.kind ? (
          <>
            {result.note ? <p className="text-muted-foreground text-sm">{result.note}</p> : null}
            {result.rows.length === 0 ? (
              <p className="border-border text-muted-foreground rounded-lg border p-8 text-center text-lg">
                No records found
              </p>
            ) : (
              <div className="border-border min-h-0 overflow-auto rounded-lg border">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/40 text-muted-foreground sticky top-0">
                    <tr>
                      {result.columns.map((c) => (
                        <th key={c.key} className={cn("px-3 py-2 font-medium whitespace-nowrap", c.type !== "text" && "text-right")}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, i) => (
                      <tr key={i} className="border-t">
                        {result.columns.map((c) => (
                          <td key={c.key} className={cn("px-3 py-2", c.type !== "text" && "text-right tabular-nums whitespace-nowrap")}>
                            {formatCell(row[c.key] ?? null, c.type)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  {result.totals ? (
                    <tfoot>
                      <tr className="bg-muted/40 border-t-2 font-semibold">
                        {result.columns.map((c) => (
                          <td key={c.key} className={cn("px-3 py-2", c.type !== "text" && "text-right tabular-nums whitespace-nowrap")}>
                            {c.key in result.totals! ? formatCell(result.totals![c.key] ?? null, c.type) : ""}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  ) : null}
                </table>
              </div>
            )}
          </>
        ) : null}
      </section>
    </div>
  );
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<p className="text-muted-foreground text-sm">Loading…</p>}>
      <ReportsPageInner />
    </Suspense>
  );
}
