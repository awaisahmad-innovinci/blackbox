import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import type {
  EntityStatus,
  ProductDetail,
  ProductListItem,
  VendorDetail,
  VendorLedger,
  VendorSku,
} from "@blackbox/shared";
import {
  expenseExceedsDrawer,
  expenseOverDrawerMessage,
  formatMoney,
  PAYMENT_TERMS_LABELS,
  roundMoney4,
  type VendorPaymentMethod,
} from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";
import { useConfirm } from "@renderer/components/confirm-provider";
import { DetailHeader } from "@renderer/components/detail-page";
import { ListTableLink, ListTableRow } from "@renderer/components/list-table-row";
import { ApiError, getApiErrorMessage } from "@renderer/lib/api/client";
import { vendorsApi } from "@renderer/lib/api/vendors";
import { loadVendorLedger, loadVendorProfile } from "@renderer/lib/local-db/entity-source";
import { commitLocalChange, isDeviceBound } from "@renderer/lib/local-db/local-write";
import { logActivityEvent } from "@renderer/lib/api/activity-logs";
import { syncNow, useSyncDataVersion } from "@renderer/lib/sync/sync-status";
import {
  canAccessVendorsModule,
  canRecordVendorPayment,
} from "@renderer/lib/sales-access";
import { useSession } from "@renderer/lib/session/context";
import { AddProductDialog } from "@renderer/features/products/AddProductDialog";
import { AddProductSkuDialog } from "@renderer/features/products/AddProductSkuDialog";
import { AddVendorSkuDialog } from "./AddVendorSkuDialog";
import {
  VendorPaymentReceipt,
  type VendorPaymentReceiptData,
} from "./VendorPaymentReceipt";
import { useNotifyError, useNotifyFeedback } from "@blackbox/ui/notify";

function contactBlock(
  detail: VendorDetail,
  type: "PRIMARY" | "OTHER" | "MANAGER" | "SALESPERSON",
  label: string,
) {
  const c = detail.contacts.find((x) => x.contactType === type);
  return (
    <div className="space-y-1">
      <h3 className="text-sm font-medium">{label}</h3>
      <p className="text-sm">{c?.name || "—"}</p>
      <p className="text-muted-foreground text-sm">{c?.phone || "—"}</p>
      <p className="text-muted-foreground text-sm">{c?.email || "—"}</p>
    </div>
  );
}

export function VendorProfilePage() {
  const { id } = useParams<{ id: string }>();
  const dataVersion = useSyncDataVersion();
  const navigate = useNavigate();
  const location = useLocation();
  const flash = (location.state as { flash?: string; vendor?: VendorDetail } | null)
    ?.flash;
  const seeded = (
    location.state as { vendor?: VendorDetail } | null
  )?.vendor;
  const { user } = useSession();
  const permissions = user?.permissions ?? [];
  const canRecordPayment =
    canAccessVendorsModule(permissions) &&
    canRecordVendorPayment(permissions);
  const [vendor, setVendor] = useState<VendorDetail | null>(seeded ?? null);
  const [ledger, setLedger] = useState<VendorLedger | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<VendorPaymentMethod>("CASH");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentNote, setPaymentNote] = useState("");
  const [paying, setPaying] = useState(false);
  const [paymentReceipt, setPaymentReceipt] =
    useState<VendorPaymentReceiptData | null>(null);
  const [skus, setSkus] = useState<VendorSku[]>([]);
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [message, setMessage] = useState<string | null>(flash ?? null);
  useNotifyFeedback(message);
  const confirm = useConfirm();
  const [statusBusy, setStatusBusy] = useState(false);
  const [addSkuOpen, setAddSkuOpen] = useState(false);
  const [createProductOpen, setCreateProductOpen] = useState(false);
  const [createSkuProduct, setCreateSkuProduct] =
    useState<ProductListItem | null>(null);
  const createSkuFromNewProductRef = useRef(false);

  function productDetailToListItem(product: ProductDetail): ProductListItem {
    return {
      id: product.id,
      name: product.name,
      productCode: product.productCode,
      brandId: product.brandId,
      brandName: product.brandName,
      categoryId: product.categoryId,
      categoryName: product.categoryName,
      productType: product.productType,
      status: product.status,
      skuCount: 0,
      totalAvailable: 0,
      supplierCount: 0,
    };
  }

  function onVendorSkuAdded(row: VendorSku, cacheWarning: boolean) {
    setSkus((prev) => (prev.some((s) => s.id === row.id) ? prev : [...prev, row]));
    if (cacheWarning) {
      setMessage("SKU saved. This device will update its local copy on the next sync.");
    }
  }

  async function recordPayment() {
    if (!id || !user) return;
    const amount = roundMoney4(Number(paymentAmount));
    if (!(amount > 0)) {
      setError("Payment amount must be greater than zero");
      return;
    }
    if (ledger && amount > ledger.credit) {
      setError(`Payment cannot exceed vendor credit (${ledger.credit})`);
      return;
    }
    const reference = paymentReference.trim();
    if (paymentMethod === "BANK" && !reference) {
      setError("Enter the transaction id");
      return;
    }
    const note = paymentNote.trim();
    const occurredAt = new Date().toISOString();
    const creditBefore = ledger?.credit;
    const owner = user.permissions.includes("web.access");
    setPaying(true);
    setError(null);
    try {
      if (await isDeviceBound()) {
        if (paymentMethod === "CASH") {
          const summary =
            await window.blackbox?.localDb?.getManagerDashboardSummary?.(
              user.id,
              owner,
              user.fullName || user.username,
            );
          const available = owner
            ? (summary?.ownerCashBalance ?? 0)
            : (summary?.drawerBalance ?? 0);
          if (expenseExceedsDrawer(amount, available)) {
            setError(expenseOverDrawerMessage(available));
            return;
          }
        }
        const entryId = crypto.randomUUID();
        await commitLocalChange({
          entityType: "vendor_ledger_entry",
          entityId: entryId,
          operation: "UPSERT",
          payload: {
            id: entryId,
            vendorId: id,
            entryType: "PAYMENT",
            amount,
            goodsReceiptId: null,
            receiptNumber: null,
            paymentMethod,
            referenceNumber: paymentMethod === "BANK" ? reference : null,
            note,
            occurredAt,
            createdAt: occurredAt,
            updatedAt: occurredAt,
          },
        });
        const expenseId =
          paymentMethod === "CASH" ? crypto.randomUUID() : null;
        if (expenseId) {
          await commitLocalChange({
            entityType: "cash_expense",
            entityId: expenseId,
            operation: "UPSERT",
            payload: {
              recordedByUserId: user.id,
              recordedByName: user.fullName || user.username,
              category: "Vendor payment",
              amount,
              note: note || `Vendor payment to ${vendor?.name ?? "vendor"}`,
              occurredAt,
              ...(owner ? { ownerCash: true } : {}),
              createdAt: occurredAt,
              updatedAt: occurredAt,
            },
          });
        }
        const methodLabel =
          paymentMethod === "BANK" ? "bank transfer" : "cash";
        const referenceLabel =
          paymentMethod === "BANK" ? ` (ref ${reference})` : "";
        await logActivityEvent(
          {
            eventType: "vendor.paid",
            actorUserId: user.id,
            summary: `${user.fullName?.trim() || user.username} paid Rs ${formatMoney(amount)} by ${methodLabel} to ${vendor?.name ?? "vendor"}${referenceLabel}`,
            metadata: {
              vendorId: id,
              entryId,
              expenseId,
              amount,
              method: paymentMethod,
              referenceNumber: paymentMethod === "BANK" ? reference : null,
            },
          },
          { actorName: user.fullName?.trim() || user.username },
        );
      } else {
        await vendorsApi.recordPayment(id, {
          amount,
          method: paymentMethod,
          referenceNumber: paymentMethod === "BANK" ? reference : undefined,
          note: note || undefined,
        });
      }
      setPaymentAmount("");
      setPaymentReference("");
      setPaymentNote("");
      let creditRemaining =
        creditBefore == null
          ? undefined
          : roundMoney4(Math.max(0, creditBefore - amount));
      try {
        const next = await loadVendorLedger(id);
        setLedger(next);
        creditRemaining = next.credit;
      } catch {
        /* payment is saved; the receipt uses the computed remainder */
      }
      setPaymentReceipt({
        vendorName: vendor?.name ?? "Vendor",
        amount,
        note,
        occurredAt,
        paidBy: user?.fullName || user?.username || "",
        creditRemaining,
      });
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to record payment"));
    } finally {
      setPaying(false);
    }
  }

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      const data = await loadVendorProfile(id);
      setVendor(data.vendor);
      setSkus(data.skus);
      setLedger(await loadVendorLedger(id));
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : "Failed to load vendor");
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  /** Switch the vendor on or off (the same as the Status field on the edit form). */
  async function onSetStatus(status: EntityStatus) {
    if (!id || !vendor) return;
    const off = status === "inactive";
    const ok = await confirm({
      title: off ? "Deactivate vendor?" : "Activate vendor?",
      description: off
        ? `${vendor.name} will be hidden from vendor pickers. You can activate them again anytime.`
        : `${vendor.name} will show in vendor pickers again.`,
      confirmLabel: off ? "Deactivate" : "Activate",
    });
    if (!ok) return;
    setStatusBusy(true);
    setError(null);
    try {
      const updated: VendorDetail = {
        ...vendor,
        status,
        updatedAt: new Date().toISOString(),
      };
      if (await isDeviceBound()) {
        await commitLocalChange({
          entityType: "vendor",
          entityId: id,
          operation: off ? "DELETE" : "UPSERT",
          payload: updated as unknown as Record<string, unknown>,
        });
        void syncNow();
        setVendor(updated);
      } else {
        const contact = (type: VendorDetail["contacts"][number]["contactType"]) => {
          const c = vendor.contacts.find((x) => x.contactType === type);
          return c ? { name: c.name ?? "", phone: c.phone ?? "", email: c.email } : undefined;
        };
        const saved = await vendorsApi.update(id, {
          name: vendor.name,
          vendorCode: vendor.vendorCode,
          groupId: vendor.groupId,
          status,
          primaryContact: contact("PRIMARY") ?? { name: "", phone: "" },
          otherContact: contact("OTHER"),
          managerContact: contact("MANAGER") ?? { name: "", phone: "" },
          salespersonContact: contact("SALESPERSON"),
          address: vendor.address,
          city: vendor.city,
          state: vendor.state,
          country: vendor.country,
          postalCode: vendor.postalCode,
          salesTarget: vendor.salesTarget,
          creditLimit: vendor.creditLimit,
          paymentTerms: vendor.paymentTerms,
          taxNumber: vendor.taxNumber,
          notes: vendor.notes,
        });
        try {
          await window.blackbox?.localDb?.upsertVendor(saved);
        } catch {
          /* optional cache */
        }
        setVendor(saved);
      }
      setMessage(off ? `${vendor.name} deactivated.` : `${vendor.name} activated.`);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, off ? "Could not deactivate the vendor" : "Could not activate the vendor"));
    } finally {
      setStatusBusy(false);
    }
  }

  async function onRestore() {
    if (!id || !vendor) return;
    setError(null);
    try {
      if (await isDeviceBound()) {
        const updated: VendorDetail = {
          ...vendor,
          status: "inactive",
          deletedAt: null,
          updatedAt: new Date().toISOString(),
        };
        await commitLocalChange({
          entityType: "vendor",
          entityId: id,
          operation: "UPSERT",
          payload: updated as unknown as Record<string, unknown>,
        });
        void syncNow();
        setVendor(updated);
        return;
      }
      const updated = await vendorsApi.restore(id);
      try {
        await window.blackbox?.localDb?.upsertVendor(updated);
      } catch {
        /* optional cache */
      }
      setVendor(updated);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to restore vendor"));
    }
  }

  if (error && !vendor) {
    return (
      <div
        role="alert"
        className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
      >
        {error}
      </div>
    );
  }

  if (!vendor) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }

  if (paymentReceipt) {
    return (
      <VendorPaymentReceipt
        receipt={paymentReceipt}
        onDone={() => setPaymentReceipt(null)}
      />
    );
  }

  return (
    <div className="bb-detail bb-vendor">
      {error ? (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
        >
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="border-border bg-muted/40 rounded-lg border px-4 py-3 text-sm">
          {message}
          <button
            type="button"
            className="text-muted-foreground ml-3 underline"
            onClick={() => setMessage(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <DetailHeader
        backTo="/vendors"
        backLabel="vendors"
        title={vendor.name}
        status={vendor.deletedAt ? "deleted" : vendor.status}
        subtitle={[vendor.vendorCode, vendor.groupName].filter(Boolean).join(" · ")}
      >
        {vendor.deletedAt ? (
          <Button variant="outline" onClick={() => void onRestore()}>
            Restore
          </Button>
        ) : (
          <>
            <Button
              variant="outline"
              onClick={() => navigate(`/vendors/${vendor.id}/edit`)}
            >
              Edit
            </Button>
            <Button
              variant="outline"
              disabled={statusBusy}
              onClick={() =>
                void onSetStatus(vendor.status === "active" ? "inactive" : "active")
              }
            >
              {vendor.status === "active" ? "Deactivate" : "Activate"}
            </Button>
          </>
        )}
      </DetailHeader>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="grid items-start gap-4">
          <section className="bb-panel space-y-3">
            <h2 className="text-lg font-medium">Overview</h2>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Vendor Name</dt>
                <dd className="font-medium">{vendor.name}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Vendor Code</dt>
                <dd className="font-medium">{vendor.vendorCode}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Group</dt>
                <dd className="font-medium">{vendor.groupName ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Status</dt>
                <dd className="font-medium capitalize">{vendor.status}</dd>
              </div>
            </dl>
          </section>

          <section className="bb-panel space-y-3">
            <h2 className="text-lg font-medium">Address</h2>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <div className="col-span-2">
                <dt className="text-muted-foreground">Address</dt>
                <dd className="whitespace-pre-wrap font-medium">
                  {vendor.address || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">City</dt>
                <dd className="font-medium">{vendor.city || "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">State / Province</dt>
                <dd className="font-medium">{vendor.state || "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Country</dt>
                <dd className="font-medium">{vendor.country || "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Postal Code</dt>
                <dd className="font-medium">{vendor.postalCode || "—"}</dd>
              </div>
            </dl>
          </section>
        </div>

        <div className="grid items-start gap-4">
          <section className="bb-panel space-y-3">
            <h2 className="text-lg font-medium">Commercial Information</h2>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Sales Target</dt>
                <dd className="font-medium tabular-nums">
                  {vendor.salesTarget ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Credit Limit</dt>
                <dd className="font-medium tabular-nums">
                  {vendor.creditLimit ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Payment Terms</dt>
                <dd className="font-medium">
                  {vendor.paymentTerms
                    ? PAYMENT_TERMS_LABELS[vendor.paymentTerms]
                    : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Tax Number</dt>
                <dd className="font-medium">{vendor.taxNumber || "—"}</dd>
              </div>
            </dl>
          </section>

          <section className="bb-panel space-y-3">
            <h2 className="text-lg font-medium">Contacts</h2>
            <div className="grid grid-cols-2 gap-3">
              {contactBlock(vendor, "PRIMARY", "Primary Contact")}
              {contactBlock(vendor, "OTHER", "Other Contact")}
              {contactBlock(vendor, "MANAGER", "Manager")}
              {contactBlock(vendor, "SALESPERSON", "Salesperson")}
            </div>
          </section>
        </div>
      </div>

      <section className="bb-panel space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-medium">Ledger</h2>
            <p className="text-muted-foreground text-sm">
              Vendor credit:{" "}
              <span className="text-foreground tabular-nums">
                {formatMoney((ledger?.credit ?? 0))}
              </span>
            </p>
          </div>
          {canRecordPayment ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void recordPayment();
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="vendor-payment-method">Method</Label>
                <select
                  id="vendor-payment-method"
                  className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                  value={paymentMethod}
                  onChange={(event) =>
                    setPaymentMethod(event.target.value as VendorPaymentMethod)
                  }
                >
                  <option value="CASH">Cash</option>
                  <option value="BANK">Bank transfer</option>
                </select>
              </div>
              {paymentMethod === "BANK" ? (
                <div className="space-y-1">
                  <Label htmlFor="vendor-payment-reference">Transaction id</Label>
                  <Input
                    id="vendor-payment-reference"
                    className="h-8 w-40"
                    value={paymentReference}
                    onChange={(event) => setPaymentReference(event.target.value)}
                  />
                </div>
              ) : null}
              <div className="space-y-1">
                <Label htmlFor="vendor-payment-amount">Amount</Label>
                <Input
                  id="vendor-payment-amount"
                  className="h-8 w-28"
                  inputMode="decimal"
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="vendor-payment-note">Note</Label>
                <Input
                  id="vendor-payment-note"
                  className="h-8 w-48"
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                />
              </div>
              <Button type="submit" size="sm" disabled={paying}>
                {paying ? "Recording…" : "Record payment"}
              </Button>
            </form>
          ) : null}
        </div>
        <div className="border-border overflow-x-auto rounded-lg border">
          <table className="bb-table w-full text-left text-sm">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Amount</th>
                <th className="px-4 py-3 font-medium">Method</th>
                <th className="px-4 py-3 font-medium">Reference</th>
                <th className="px-4 py-3 font-medium">Receipt</th>
                <th className="px-4 py-3 font-medium">Note</th>
              </tr>
            </thead>
            <tbody>
              {(ledger?.entries.length ?? 0) === 0 ? (
                <tr className="border-border border-t">
                  <td
                    colSpan={7}
                    className="text-muted-foreground px-4 py-6 text-center"
                  >
                    No ledger entries yet.
                  </td>
                </tr>
              ) : (
                ledger?.entries.map((entry) => (
                  <tr key={entry.id} className="border-border border-t">
                    <td className="px-4 py-3">
                      {new Date(entry.occurredAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      {entry.entryType === "CHARGE" ? "Charge" : "Payment"}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatMoney(entry.amount)}
                    </td>
                    <td className="px-4 py-3">
                      {entry.paymentMethod === "CASH"
                        ? "Cash"
                        : entry.paymentMethod === "BANK"
                          ? "Bank transfer"
                          : "—"}
                    </td>
                    <td className="px-4 py-3">{entry.referenceNumber || "—"}</td>
                    <td className="px-4 py-3">{entry.receiptNumber || "—"}</td>
                    <td className="px-4 py-3">{entry.note || "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bb-panel space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-medium">Supplied SKUs</h2>
          <Button size="sm" onClick={() => setAddSkuOpen(true)}>
            + Add SKU
          </Button>
        </div>
        <div className="border-border overflow-x-auto rounded-lg border">
          <table className="bb-table w-full text-left text-sm">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium">Variant</th>
                <th className="px-4 py-3 font-medium">SKU</th>
                <th className="px-4 py-3 font-medium">Cost</th>
                <th className="px-4 py-3 font-medium">MOQ</th>
              </tr>
            </thead>
            <tbody>
              {skus.length === 0 ? (
                <tr className="border-border border-t">
                  <td
                    colSpan={5}
                    className="text-muted-foreground px-4 py-6 text-center"
                  >
                    No SKUs linked yet.
                  </td>
                </tr>
              ) : (
                skus.map((row) => (
                  <ListTableRow
                    key={row.id}
                    onActivate={() => navigate(`/skus/${row.productSkuId}`)}
                  >
                    <td className="px-4 py-3">
                      <ListTableLink
                        to={`/skus/${row.productSkuId}`}
                        className="text-primary hover:underline"
                      >
                        {row.productName}
                      </ListTableLink>
                    </td>
                    <td className="px-4 py-3">{row.variantName || "—"}</td>
                    <td className="px-4 py-3">{row.sku}</td>
                    <td className="px-4 py-3 tabular-nums">{formatMoney(row.purchasePrice)}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {row.minimumOrderQuantity}
                    </td>
                  </ListTableRow>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-muted-foreground text-sm">
        <span className="text-foreground font-semibold">Purchase Orders.</span> Coming
        in a later phase.
      </p>

      <AddVendorSkuDialog
        open={addSkuOpen && !createSkuProduct && !createProductOpen}
        vendor={vendor}
        existingProductSkuIds={skus.map((s) => s.productSkuId)}
        onClose={() => setAddSkuOpen(false)}
        onLinked={(row, cacheWarning) => {
          setAddSkuOpen(false);
          onVendorSkuAdded(row, cacheWarning);
          if (!cacheWarning) {
            setMessage("SKU linked to vendor.");
          }
        }}
        onStartCreateProduct={(product) => {
          createSkuFromNewProductRef.current = false;
          setCreateSkuProduct(product);
        }}
        onStartCreateNewProduct={() => setCreateProductOpen(true)}
      />

      <AddProductDialog
        open={createProductOpen}
        onClose={() => setCreateProductOpen(false)}
        onCreated={(product, cacheWarning) => {
          setCreateProductOpen(false);
          createSkuFromNewProductRef.current = true;
          setCreateSkuProduct(productDetailToListItem(product));
          if (cacheWarning) {
            setMessage("Product saved. This device will update its local copy on the next sync.");
          }
        }}
      />

      {createSkuProduct ? (
        <AddProductSkuDialog
          open
          productId={createSkuProduct.id}
          productName={createSkuProduct.name}
          linkToVendor={vendor}
          onClose={() => setCreateSkuProduct(null)}
          onCreated={() => {}}
          onVendorSkuLinked={(row, cacheWarning) => {
            const fromNewProduct = createSkuFromNewProductRef.current;
            createSkuFromNewProductRef.current = false;
            setCreateSkuProduct(null);
            setAddSkuOpen(false);
            onVendorSkuAdded(row, cacheWarning);
            setMessage(
              cacheWarning
                ? fromNewProduct
                  ? "Product and SKU created and linked. This device will update its local copy on the next sync."
                  : "SKU created and linked. This device will update its local copy on the next sync."
                : fromNewProduct
                  ? "Product and SKU created and linked to vendor."
                  : "SKU created and linked to vendor.",
            );
          }}
        />
      ) : null}
    </div>
  );
}
