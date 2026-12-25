import { useEffect, useState } from "react";
import { formatMoney } from "@blackbox/shared";
import { useLocation, useParams } from "react-router-dom";
import type { InventoryOutReturnDetail } from "@blackbox/shared";
import { DetailHeader } from "@renderer/components/detail-page";
import { ListTableRow } from "@renderer/components/list-table-row";
import { PrintButton } from "@renderer/components/print-button";
import { PrintDocument } from "@renderer/components/print-document";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import { loadInventoryOutReturn } from "@renderer/lib/local-db/entity-source";
import { useSyncDataVersion } from "@renderer/lib/sync/sync-status";
import { useNotifyError } from "@blackbox/ui/notify";

export function InventoryOutReturnDetailPage() {
  const { id } = useParams<{ id: string }>();
  const dataVersion = useSyncDataVersion();
  const location = useLocation();
  const seeded = (
    location.state as { detail?: InventoryOutReturnDetail } | null
  )?.detail;
  const [detail, setDetail] = useState<InventoryOutReturnDetail | null>(
    seeded ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void loadInventoryOutReturn(id)
      .then((row) => {
        if (!cancelled) {
          setDetail(row);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled && !seeded) {
          setError(getApiErrorMessage(err, "Failed to load return"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id, seeded, dataVersion]);

  if (error && !detail) {
    return (
      <div
        role="alert"
        className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
      >
        {error}
      </div>
    );
  }

  if (!detail) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }

  return (
    <div className="bb-detail">
    <PrintDocument title="Inventory out return">
      <DetailHeader
        backTo="/inventory/out-returns"
        backLabel="out returns"
        title={detail.returnNumber}
        status={detail.status}
        subtitle="Inventory out return"
      >
        <PrintButton />
      </DetailHeader>

      <section className="bb-panel">
      <h2>Overview</h2>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Warehouse</dt>
          <dd>{detail.warehouseName}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Return date</dt>
          <dd>{detail.returnDate}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Total</dt>
          <dd>{formatMoney(detail.total)}</dd>
        </div>
      </dl>
      </section>

      <section className="bb-panel">
      <h2>Items</h2>
      <div className="border-border overflow-x-auto rounded-lg border">
        <table className="bb-table w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/40 text-left">
              <th className="px-4 py-2">SKU</th>
              <th className="px-4 py-2 text-right">Qty</th>
              <th className="px-4 py-2 text-right">Unit cost</th>
              <th className="px-4 py-2 text-right">Line total</th>
            </tr>
          </thead>
          <tbody>
            {detail.items.map((line) => (
              <ListTableRow key={line.id}>
                <td className="px-4 py-2">
                  <div className="font-medium">{line.sku}</div>
                  <div className="text-muted-foreground text-xs">
                    {line.productName} {line.variantName}
                  </div>
                </td>
                <td className="px-4 py-2 text-right">{line.quantity}</td>
                <td className="px-4 py-2 text-right">{formatMoney(line.unitCost)}</td>
                <td className="px-4 py-2 text-right">{formatMoney(line.lineTotal)}</td>
              </ListTableRow>
            ))}
          </tbody>
        </table>
      </div>
      </section>
    </PrintDocument>
    </div>
  );
}
