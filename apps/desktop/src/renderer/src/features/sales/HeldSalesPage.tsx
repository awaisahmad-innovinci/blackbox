import { useEffect, useState } from "react";
import { formatMoney } from "@blackbox/shared";
import { useNavigate } from "react-router-dom";
import type { SaleListItem } from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import { ListTableLink, ListTableRow } from "@renderer/components/list-table-row";
import { useConfirm } from "@renderer/components/confirm-provider";
import { useSupervisorTotp } from "@renderer/components/supervisor-totp-provider";
import { discardHeldBillWithApproval } from "@renderer/lib/discard-held-bill";
import { loadSales } from "@renderer/lib/local-db/entity-source";
import { readOpenSaleId } from "@renderer/lib/open-sale";
import { defaultRouteForUser } from "@renderer/lib/sales-access";
import { useSession } from "@renderer/lib/session/context";
import { useSalesAccess } from "@renderer/lib/use-sales-access";
import { useSyncDataVersion } from "@renderer/lib/sync/sync-status";
import { useNotifyError } from "@blackbox/ui/notify";

export function HeldSalesPage() {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { promptSupervisorTotp } = useSupervisorTotp();
  const { user } = useSession();
  const permissions = user?.permissions ?? [];
  const { canWrite, canReadList, canReadTill } = useSalesAccess();
  const dataVersion = useSyncDataVersion();
  const [items, setItems] = useState<SaleListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [discardingId, setDiscardingId] = useState<string | null>(null);

  useEffect(() => {
    if (!canWrite) navigate(defaultRouteForUser(permissions), { replace: true });
  }, [canWrite, navigate, permissions]);

  async function refreshHeldBills() {
    setLoading(true);
    try {
      // Only this cashier's held bills (matches the till-close check), all pages.
      const openSaleId = await readOpenSaleId(user?.id);
      const rows: SaleListItem[] = [];
      for (let page = 1; ; page += 1) {
        const res = await loadSales({
          status: "DRAFT",
          postedBy: user?.id,
          page,
          pageSize: 100,
        });
        rows.push(...res.items);
        if (res.items.length === 0 || rows.length >= res.total) break;
      }
      setItems(openSaleId ? rows.filter((row) => row.id !== openSaleId) : rows);
      setError(null);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load held bills"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshHeldBills();
  }, [dataVersion, user?.id]);

  async function onDiscard(id: string, saleNumber: string) {
    if (!user) return;

    setDiscardingId(id);
    setError(null);
    try {
      const result = await discardHeldBillWithApproval({
        saleId: id,
        saleNumber,
        user,
        confirm,
        promptSupervisorTotp,
      });
      if (!result.ok) {
        if (result.reason === "cancelled") return;
        setError(result.message ?? "Failed to discard held bill");
        return;
      }
      setItems((prev) => prev.filter((row) => row.id !== id));
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to discard held bill"));
    } finally {
      setDiscardingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Held bills</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Paused sales on this device — stock is reserved until you post or
            discard
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => navigate("/sales/new")}>
            New sale
          </Button>
          {canReadList ? (
            <Button variant="outline" onClick={() => navigate("/sales")}>
              Past sales
            </Button>
          ) : canReadTill ? (
            <Button variant="outline" onClick={() => navigate("/sales/till")}>
              My till
            </Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : null}

      {loading && items.length === 0 ? (
        <p className="text-muted-foreground text-sm">Loading held bills…</p>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground text-sm">No held bills on this device.</p>
      ) : (
        <div className="border-border overflow-x-auto rounded-lg border">
          <table className="bb-table w-full text-left text-sm">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Hold #</th>
                <th className="px-4 py-3 font-medium">Warehouse</th>
                <th className="px-4 py-3 font-medium">Items</th>
                <th className="px-4 py-3 font-medium">Total</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <ListTableRow key={row.id}>
                  <td className="px-4 py-3">
                    <ListTableLink to={`/sales/${row.id}`}>
                      {row.saleNumber}
                    </ListTableLink>
                  </td>
                  <td className="px-4 py-3">{row.warehouseName}</td>
                  <td className="px-4 py-3 tabular-nums">{row.itemCount}</td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatMoney(row.total)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => navigate(`/sales/new/${row.id}`)}
                      >
                        Resume
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={discardingId === row.id}
                        onClick={() => void onDiscard(row.id, row.saleNumber)}
                      >
                        {discardingId === row.id ? "Discarding…" : "Discard"}
                      </Button>
                    </div>
                  </td>
                </ListTableRow>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
