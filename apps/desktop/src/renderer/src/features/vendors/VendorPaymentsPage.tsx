import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  formatMoney,
  roundMoney4,
  type VendorCreditLedger,
  type VendorListItem,
  type VendorPaymentListItem,
  type VendorPaymentMethod,
} from "@blackbox/shared";
import { useNavigate } from "react-router-dom";
import { Button } from "@blackbox/ui/button";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import { canRecordVendorPayment } from "@renderer/lib/sales-access";
import { syncNow } from "@renderer/lib/sync/sync-status";
import { ListTableLink, ListTableRow } from "@renderer/components/list-table-row";
import {
  KEYBOARD_HINT_LIST_ROWS,
  KeyboardHints,
} from "@renderer/components/keyboard-hints";
import {
  FILTER_SELECT_CLASS,
  filterSelectProps,
  ListFilterNav,
} from "@renderer/components/list-filter-nav";
import {
  loadVendorCredits,
  loadVendorPayments,
  loadAllVendors,
} from "@renderer/lib/local-db/entity-source";
import {
  barcodeScanInputProps,
  useBarcodeScanTarget,
} from "@renderer/lib/barcode-scan";
import {
  DEFAULT_LIST_PAGE_SIZE,
  ListPagination,
  useResetPageOnFilterChange,
} from "@renderer/components/list-pagination";
import { useSession } from "@renderer/lib/session/context";
import {
  VendorPaymentReceipt,
  type VendorPaymentReceiptData,
} from "./VendorPaymentReceipt";
import { recordVendorPaymentDesktop } from "./record-vendor-payment";

function money(value: number): string {
  return `Rs ${formatMoney(value)}`;
}

export function VendorPaymentsPage() {
  const navigate = useNavigate();
  const { user } = useSession();
  const permissions = user?.permissions ?? [];
  const canRecordPayment = canRecordVendorPayment(permissions);
  const isOwner = permissions.includes("web.access");
  const [printReceipt, setPrintReceipt] =
    useState<VendorPaymentReceiptData | null>(null);
  const [vendors, setVendors] = useState<VendorListItem[]>([]);
  const [vendorId, setVendorId] = useState("");
  const [search, setSearch] = useState("");
  const [credits, setCredits] = useState<VendorCreditLedger | null>(null);
  const [allCredits, setAllCredits] = useState<VendorCreditLedger | null>(null);
  const [creditsLoading, setCreditsLoading] = useState(true);
  const [allCreditsLoading, setAllCreditsLoading] = useState(true);
  const [items, setItems] = useState<VendorPaymentListItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_LIST_PAGE_SIZE);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [paymentsRefreshKey, setPaymentsRefreshKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [payVendorId, setPayVendorId] = useState("");
  const [payMethod, setPayMethod] = useState<VendorPaymentMethod>("CASH");
  const [payAmount, setPayAmount] = useState("");
  const [payReference, setPayReference] = useState("");
  const [payNote, setPayNote] = useState("");
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [drawerMax, setDrawerMax] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const reloadAllCredits = useCallback(async () => {
    setAllCreditsLoading(true);
    try {
      const res = await loadVendorCredits();
      setAllCredits(res);
      setPayVendorId((current) => {
        if (current && res.vendors.some((row) => row.vendorId === current)) {
          return current;
        }
        return (
          res.vendors.find((row) => row.credit > 0)?.vendorId ??
          res.vendors[0]?.vendorId ??
          ""
        );
      });
    } catch {
      /* pay picker may stay empty */
    } finally {
      setAllCreditsLoading(false);
    }
  }, []);

  useBarcodeScanTarget({
    kind: "search",
    enabled: true,
    inputRef: searchRef,
    onScan: setSearch,
  });

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    void loadAllVendors({ status: "active" })
      .then(setVendors)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!canRecordPayment) return;
    void reloadAllCredits();
  }, [canRecordPayment, reloadAllCredits]);

  useEffect(() => {
    if (!canRecordPayment || !user?.id) return;
    let cancelled = false;
    void window.blackbox?.localDb
      ?.getManagerDashboardSummary?.(
        user.id,
        isOwner,
        user.fullName || user.username,
      )
      ?.then((summary) => {
        if (cancelled) return;
        setDrawerMax(
          isOwner
            ? (summary?.ownerCashBalance ?? 0)
            : (summary?.drawerBalance ?? 0),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [canRecordPayment, isOwner, user?.fullName, user?.id, user?.username]);

  useResetPageOnFilterChange(setPage, [vendorId, search]);

  useEffect(() => {
    let cancelled = false;
    setCreditsLoading(true);
    void loadVendorCredits({ vendorId: vendorId || undefined })
      .then((res) => {
        if (!cancelled) {
          setCredits(res);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(getApiErrorMessage(err, "Failed to load vendor credit"));
        }
      })
      .finally(() => {
        if (!cancelled) setCreditsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [vendorId]);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      setLoading(true);
      void loadVendorPayments({
        vendorId: vendorId || undefined,
        search: search.trim() || undefined,
        page,
        pageSize,
      })
        .then((res) => {
          if (!cancelled) {
            setItems(res.items);
            setTotal(res.total);
            setError(null);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setError(getApiErrorMessage(err, "Failed to load vendor payments"));
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [vendorId, search, page, pageSize, paymentsRefreshKey]);

  async function onPayVendor(event: FormEvent) {
    event.preventDefault();
    if (!user || paying) return;
    const selected = allCredits?.vendors.find(
      (row) => row.vendorId === payVendorId,
    );
    if (!selected) return;
    setPaying(true);
    setPayError(null);
    try {
      const result = await recordVendorPaymentDesktop({
        vendorId: selected.vendorId,
        vendorName: selected.vendorName || "Vendor",
        amount: roundMoney4(Number(payAmount)),
        method: payMethod,
        reference: payReference,
        note: payNote,
        vendorCredit: selected.credit,
        user,
      });
      await syncNow();
      setPayAmount("");
      setPayReference("");
      setPayNote("");
      setPage(1);
      setPaymentsRefreshKey((k) => k + 1);
      await reloadAllCredits();
      setCreditsLoading(true);
      try {
        const filtered = await loadVendorCredits({
          vendorId: vendorId || undefined,
        });
        setCredits(filtered);
      } catch (err: unknown) {
        setError(getApiErrorMessage(err, "Failed to load vendor credit"));
      } finally {
        setCreditsLoading(false);
      }
      const summary =
        await window.blackbox?.localDb?.getManagerDashboardSummary?.(
          user.id,
          isOwner,
          user.fullName || user.username,
        );
      if (summary) {
        setDrawerMax(
          isOwner
            ? (summary.ownerCashBalance ?? 0)
            : (summary.drawerBalance ?? 0),
        );
      }
      setPrintReceipt({
        vendorName: result.vendorName,
        amount: result.amount,
        note: result.note,
        occurredAt: result.occurredAt,
        paidBy: user.fullName || user.username || "",
        creditRemaining: result.creditRemaining,
      });
    } catch (err: unknown) {
      setPayError(getApiErrorMessage(err, "Failed to record payment"));
    } finally {
      setPaying(false);
    }
  }

  if (printReceipt) {
    return (
      <VendorPaymentReceipt
        receipt={printReceipt}
        onDone={() => setPrintReceipt(null)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Vendor Payments
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Each payment recorded against a vendor, including cash paid when a
          purchase was received.
        </p>
      </div>

      {error ? (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
        >
          {error}
        </div>
      ) : null}

      {canRecordPayment ? (
        <section className="border-border space-y-3 rounded-lg border p-4">
          <div>
            <h2 className="text-lg font-medium">Pay a vendor</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              {payMethod === "CASH"
                ? isOwner
                  ? `Cash comes out of the owner drawer. Maximum ${money(drawerMax ?? 0)}.`
                  : `Cash comes out of your manager drawer. Maximum ${money(drawerMax ?? 0)}.`
                : "A bank transfer does not change the drawer. Enter the transaction id."}
            </p>
          </div>
          {payError ? (
            <div
              role="alert"
              className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
            >
              {payError}
            </div>
          ) : null}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => void onPayVendor(event)}
          >
            <div className="space-y-1">
              <Label htmlFor="vendor-payments-pay-vendor">Vendor</Label>
              <select
                id="vendor-payments-pay-vendor"
                className={FILTER_SELECT_CLASS}
                {...filterSelectProps()}
                value={payVendorId}
                onChange={(e) => setPayVendorId(e.target.value)}
                disabled={allCreditsLoading}
              >
                {(allCredits?.vendors.length ?? 0) === 0 ? (
                  <option value="">No vendors</option>
                ) : null}
                {allCredits?.vendors.map((row) => (
                  <option key={row.vendorId} value={row.vendorId}>
                    {row.vendorName || "Vendor"} · {money(row.credit)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="vendor-payments-pay-method">Method</Label>
              <select
                id="vendor-payments-pay-method"
                className={FILTER_SELECT_CLASS}
                {...filterSelectProps()}
                value={payMethod}
                onChange={(e) =>
                  setPayMethod(e.target.value as VendorPaymentMethod)
                }
              >
                <option value="CASH">Cash</option>
                <option value="BANK">Bank transfer</option>
              </select>
            </div>
            {payMethod === "BANK" ? (
              <div className="space-y-1">
                <Label htmlFor="vendor-payments-pay-reference">Transaction id</Label>
                <Input
                  id="vendor-payments-pay-reference"
                  className="h-8 w-40"
                  value={payReference}
                  onChange={(e) => setPayReference(e.target.value)}
                />
              </div>
            ) : null}
            <div className="space-y-1">
              <Label htmlFor="vendor-payments-pay-amount">Amount</Label>
              <Input
                id="vendor-payments-pay-amount"
                className="h-8 w-28"
                inputMode="decimal"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="vendor-payments-pay-note">Note</Label>
              <Input
                id="vendor-payments-pay-note"
                className="h-8 w-48"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
              />
            </div>
            <Button type="submit" size="sm" disabled={paying || !payVendorId}>
              {paying ? "Recording…" : "Record payment"}
            </Button>
          </form>
        </section>
      ) : null}

      <ListFilterNav>
        <Input
          ref={searchRef}
          {...barcodeScanInputProps()}
          className="max-w-xs"
          placeholder="Vendor, reference, or note"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className={FILTER_SELECT_CLASS}
          {...filterSelectProps()}
          value={vendorId}
          onChange={(e) => setVendorId(e.target.value)}
        >
          <option value="">All vendors</option>
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </ListFilterNav>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-lg font-medium">Vendor credit</h2>
          <p className="text-sm">
            Total owed:{" "}
            <span className="tabular-nums font-medium">
              {creditsLoading
                ? "…"
                :formatMoney((credits?.totalCredit ?? 0))}
            </span>
          </p>
        </div>
        <div className="border-border overflow-hidden rounded-lg border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Vendor</th>
                <th className="px-4 py-3 font-medium">Charges</th>
                <th className="px-4 py-3 font-medium">Payments</th>
                <th className="px-4 py-3 font-medium">Credit</th>
              </tr>
            </thead>
            <tbody>
              {creditsLoading ? (
                <tr>
                  <td colSpan={4} className="text-muted-foreground px-4 py-6">
                    Loading…
                  </td>
                </tr>
              ) : (credits?.vendors.length ?? 0) === 0 ? (
                <tr>
                  <td colSpan={4} className="text-muted-foreground px-4 py-6">
                    No vendor credit yet.
                  </td>
                </tr>
              ) : (
                credits?.vendors.map((row) => (
                  <ListTableRow
                    key={row.vendorId}
                    onActivate={() => navigate(`/vendors/${row.vendorId}`)}
                  >
                    <td className="px-4 py-3">
                      <ListTableLink
                        to={`/vendors/${row.vendorId}`}
                        className="text-primary hover:underline"
                      >
                        {row.vendorName || "Vendor"}
                      </ListTableLink>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatMoney(row.charges)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatMoney(row.payments)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{formatMoney(row.credit)}</td>
                  </ListTableRow>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Payments</h2>
      <div className="border-border overflow-hidden rounded-lg border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">When</th>
              <th className="px-4 py-3 font-medium">Vendor</th>
              <th className="px-4 py-3 font-medium">Amount</th>
              <th className="px-4 py-3 font-medium">Method</th>
              <th className="px-4 py-3 font-medium">Reference</th>
              <th className="px-4 py-3 font-medium">Receipt</th>
              <th className="px-4 py-3 font-medium">Note</th>
              <th className="no-print px-4 py-3 font-medium">Print</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={8} className="text-muted-foreground px-4 py-6">
                  Loading…
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={8} className="text-muted-foreground px-4 py-6">
                  No vendor payments found.
                </td>
              </tr>
            ) : (
              items.map((row) => (
                <ListTableRow
                  key={row.id}
                  onActivate={() => navigate(`/vendors/${row.vendorId}`)}
                >
                  <td className="px-4 py-3 tabular-nums">
                    {new Date(row.occurredAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    <ListTableLink
                      to={`/vendors/${row.vendorId}`}
                      className="text-primary hover:underline"
                    >
                      {row.vendorName || "Vendor"}
                    </ListTableLink>
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatMoney(row.amount)}
                  </td>
                  <td className="px-4 py-3">
                    {row.paymentMethod === "CASH"
                      ? "Cash"
                      : row.paymentMethod === "BANK"
                        ? "Bank transfer"
                        : "—"}
                  </td>
                  <td className="px-4 py-3">{row.referenceNumber || "—"}</td>
                  <td className="px-4 py-3">{row.receiptNumber || "—"}</td>
                  <td className="px-4 py-3">{row.note || "—"}</td>
                  <td className="no-print px-4 py-3">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setPrintReceipt({
                          vendorName: row.vendorName,
                          amount: row.amount,
                          note: row.note,
                          occurredAt: row.occurredAt,
                          paidBy: user?.fullName || user?.username || "",
                        })
                      }
                    >
                      Print
                    </Button>
                  </td>
                </ListTableRow>
              ))
            )}
          </tbody>
        </table>
      </div>
      </section>

      <ListPagination
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
      />
      <KeyboardHints hints={[KEYBOARD_HINT_LIST_ROWS]} />
    </div>
  );
}
