import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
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
import { ReportPeriodPicker, type ReportDates } from "@renderer/components/report-period-picker";
import { FILTER_SELECT_CLASS, filterSelectProps } from "@renderer/components/list-filter-nav";
import { downloadTextFile } from "@renderer/lib/download-file";
import { useSession } from "@renderer/lib/session/context";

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

/**
 * All store reports in one page. The list only shows the reports the signed-in role may see
 * (REPORT_DEFS in @blackbox/shared). Keys: 1–9 pick a report, D/W/M/R pick the period, Ctrl+E downloads CSV.
 */
export function ReportsPage() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const defs = useMemo(() => reportsForPermissions(user?.permissions ?? []), [user?.permissions]);
  const requested = params.get("kind") as ReportKind | null;
  const kind: ReportKind | undefined =
    defs.find((d) => d.kind === requested)?.kind ?? defs[0]?.kind;
  const def = defs.find((d) => d.kind === kind);

  const [dates, setDates] = useState<ReportDates>(() => resolveReportPeriod("today"));
  const [sort, setSort] = useState<"high" | "low">("high");
  const [groupBy, setGroupBy] = useState<"hour" | "day">("hour");
  const [days, setDays] = useState<30 | 60 | 90>(30);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);

  const selectKind = (next: ReportKind) => setParams({ kind: next }, { replace: true });

  useEffect(() => {
    if (!kind) return;
    const query: ReportQuery = { kind, ...dates, userId: user?.id, sort, groupBy, days };
    let cancelled = false;
    setLoading(true);
    setError(null);
    const load = window.blackbox?.localDb?.report;
    if (!load) {
      setError("Reports need the desktop app's local data.");
      setLoading(false);
      return;
    }
    void load(query)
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
  }, [kind, dates, user?.id, sort, groupBy, days]);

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
  const isShift = def.kind === "my-shift";

  return (
    <div className="flex min-h-0 w-full flex-col gap-4 p-4 lg:flex-row lg:p-6">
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
          {!isShift ? (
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
          ) : null}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {def.period ? <ReportPeriodPicker value={dates} onChange={setDates} /> : null}
          {def.kind === "sales-by-product" ? (
            <select className={FILTER_SELECT_CLASS} {...filterSelectProps()} value={sort} onChange={(e) => setSort(e.target.value as "high" | "low")}>
              <option value="high">Highest first</option>
              <option value="low">Lowest first</option>
            </select>
          ) : null}
          {def.kind === "sales-by-time" ? (
            <select className={FILTER_SELECT_CLASS} {...filterSelectProps()} value={groupBy} onChange={(e) => setGroupBy(e.target.value as "hour" | "day")}>
              <option value="hour">By hour</option>
              <option value="day">By day</option>
            </select>
          ) : null}
          {def.kind === "slow-moving" ? (
            <select className={FILTER_SELECT_CLASS} {...filterSelectProps()} value={days} onChange={(e) => setDays(Number(e.target.value) as 30 | 60 | 90)}>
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
            ) : isShift ? (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                {result.columns.map((c) => (
                  <div key={c.key} className="border-border bg-card rounded-xl border p-4">
                    <p className="text-muted-foreground text-sm font-medium">{c.label}</p>
                    <p className="mt-1 text-3xl font-bold tabular-nums">
                      {formatCell(result.rows[0]![c.key] ?? null, c.type)}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="border-border min-h-0 overflow-auto rounded-lg border">
                <table className="bb-table w-full text-left text-sm">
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
