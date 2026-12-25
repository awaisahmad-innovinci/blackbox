import { useEffect, useState } from "react";
import type { SkuBarcode, SkuBarcodeLookupResult } from "@blackbox/shared";
import { poAllowsOrderUnitChoice } from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@blackbox/ui/dialog";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import { skusApi } from "@renderer/lib/api/skus";
import { lookupSkuByBarcode } from "@renderer/lib/local-db/entity-source";
import { commitLocalChange, isDeviceBound } from "@renderer/lib/local-db/local-write";
import { handleDialogOpenChange } from "@renderer/lib/on-dialog-open-change";
import { syncNow } from "@renderer/lib/sync/sync-status";
import { useConfirm } from "@renderer/components/confirm-provider";
import { AddSkuBarcodeDialog } from "@renderer/features/skus/AddSkuBarcodeDialog";
import { useNotifyError } from "@blackbox/ui/notify";

function duplicateBarcodeMessage(row: SkuBarcodeLookupResult): string {
  return `This barcode already exists on ${row.productName} (${row.sku})`;
}

function isDuplicateBarcodeError(message: string): boolean {
  const text = message.toLowerCase();
  return (
    text.includes("this barcode already exists") ||
    text.includes("barcode is already assigned") ||
    (text.includes("unique constraint failed") &&
      text.includes("product_sku_barcodes"))
  );
}

type DraftBarcode = SkuBarcode & {
  barcodeInput: string;
  multiplierInput: string;
};

function toDraft(row: SkuBarcode): DraftBarcode {
  return {
    ...row,
    barcodeInput: row.barcode,
    multiplierInput: String(row.quantityMultiplier ?? 1),
  };
}

async function loadBarcodes(skuId: string): Promise<SkuBarcode[]> {
  if (await isDeviceBound()) {
    return (await window.blackbox?.localDb?.listSkuBarcodes?.(skuId)) ?? [];
  }
  return skusApi.listBarcodes(skuId);
}

export function UpdateReceiveSkuBarcodeDialog({
  open,
  skuId,
  productLabel,
  unitsPerPurchaseUnit = 1,
  purchaseUnitName = null,
  barcodes,
  onClose,
  onChanged,
}: {
  open: boolean;
  skuId: string;
  productLabel: string;
  unitsPerPurchaseUnit?: number;
  purchaseUnitName?: string | null;
  barcodes: SkuBarcode[];
  onClose: () => void;
  onChanged: (rows: SkuBarcode[]) => void;
}) {
  const confirm = useConfirm();
  const [rows, setRows] = useState<DraftBarcode[]>(() => barcodes.map(toDraft));
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRows(barcodes.map(toDraft));
    setError(null);
    setSavingId(null);
    setAddOpen(false);
  }, [open, barcodes]);

  function publish(next: SkuBarcode[]) {
    setRows(next.map(toDraft));
    onChanged(next);
  }

  async function refreshFromStore() {
    const next = await loadBarcodes(skuId);
    publish(next);
    return next;
  }

  async function onSaveRow(row: DraftBarcode) {
    const code = row.barcodeInput.trim();
    const multiplierN = Number(row.multiplierInput);
    if (!code) {
      setError("Barcode is required");
      return;
    }
    if (!row.multiplierInput.trim() || Number.isNaN(multiplierN) || multiplierN <= 0) {
      setError("Qty per scan must be greater than zero");
      return;
    }
    setSavingId(row.id);
    setError(null);
    try {
      if (code !== row.barcode) {
        const dup = await lookupSkuByBarcode(code);
        if (dup) {
          setError(duplicateBarcodeMessage(dup));
          return;
        }
      }
      const nextRow: SkuBarcode = {
        id: row.id,
        productSkuId: skuId,
        barcode: code,
        status: "active",
        quantityMultiplier: multiplierN,
      };
      if (await isDeviceBound()) {
        await commitLocalChange({
          entityType: "product_sku_barcode",
          entityId: row.id,
          operation: "UPSERT",
          payload: nextRow as unknown as Record<string, unknown>,
        });
        void syncNow();
        await refreshFromStore();
        return;
      }
      const saved = await skusApi.updateBarcode(skuId, row.id, {
        barcode: code,
        quantityMultiplier: multiplierN,
      });
      try {
        await window.blackbox?.localDb?.upsertSkuBarcode?.(saved);
      } catch {
        /* optional cache */
      }
      await refreshFromStore();
    } catch (err: unknown) {
      const message = getApiErrorMessage(err, "Failed to update barcode");
      if (isDuplicateBarcodeError(message)) {
        const dup = await lookupSkuByBarcode(code).catch(() => null);
        setError(
          dup ? duplicateBarcodeMessage(dup) : "This barcode already exists",
        );
      } else {
        setError(message);
      }
    } finally {
      setSavingId(null);
    }
  }

  async function onRemoveRow(row: DraftBarcode) {
    const ok = await confirm({
      title: "Remove barcode?",
      description: `Remove barcode ${row.barcode}? It will no longer scan to this SKU.`,
      confirmLabel: "Remove",
    });
    if (!ok) return;
    setSavingId(row.id);
    setError(null);
    try {
      if (await isDeviceBound()) {
        await commitLocalChange({
          entityType: "product_sku_barcode",
          entityId: row.id,
          operation: "DELETE",
          payload: {
            productSkuId: skuId,
            barcode: row.barcode,
            status: "inactive",
          },
        });
        void syncNow();
        await refreshFromStore();
        return;
      }
      await skusApi.removeBarcode(skuId, row.id);
      try {
        await window.blackbox?.localDb?.deleteSkuBarcode?.(row.id, skuId);
      } catch {
        /* optional cache */
      }
      await refreshFromStore();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to remove barcode"));
    } finally {
      setSavingId(null);
    }
  }

  function handleOpenChange(next: boolean) {
    handleDialogOpenChange(next, onClose, savingId == null && !addOpen);
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="fixed top-1/2 left-1/2 max-h-[85vh] w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Update barcode</DialogTitle>
          </DialogHeader>
          <p className="text-muted-foreground text-sm">{productLabel}</p>
          {error ? (
            <div className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm">
              {error}
            </div>
          ) : null}
          {rows.length === 0 ? (
            <p className="text-muted-foreground text-sm">No barcodes yet.</p>
          ) : (
            <div className="space-y-3">
              {rows.map((row) => {
                const multiplierN = Number(row.multiplierInput);
                const multiplierError =
                  !row.multiplierInput.trim() ||
                  Number.isNaN(multiplierN) ||
                  multiplierN <= 0
                    ? "Qty per scan must be greater than zero"
                    : null;
                const dirty =
                  row.barcodeInput.trim() !== row.barcode ||
                  Number(row.multiplierInput) !== row.quantityMultiplier;
                return (
                  <div
                    key={row.id}
                    className="border-border grid gap-3 rounded-md border p-3 sm:grid-cols-[1fr_8rem_auto]"
                  >
                    <div className="space-y-1.5">
                      <Label htmlFor={`barcode-${row.id}`}>Barcode</Label>
                      <Input
                        id={`barcode-${row.id}`}
                        value={row.barcodeInput}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((item) =>
                              item.id === row.id
                                ? { ...item, barcodeInput: e.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`qty-${row.id}`}>Qty per scan</Label>
                      <Input
                        id={`qty-${row.id}`}
                        value={row.multiplierInput}
                        aria-invalid={Boolean(multiplierError)}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((item) =>
                              item.id === row.id
                                ? { ...item, multiplierInput: e.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="flex items-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={!dirty || Boolean(multiplierError) || savingId != null}
                        onClick={() => void onSaveRow(row)}
                      >
                        {savingId === row.id ? "Saving…" : "Save"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={savingId != null}
                        onClick={() => void onRemoveRow(row)}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {poAllowsOrderUnitChoice({ purchaseUnitName }) ? (
            <p className="text-muted-foreground text-xs">
              Use 1 for piece barcode, {unitsPerPurchaseUnit} for box barcode.
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setAddOpen(true)}
              disabled={savingId != null}
            >
              Add barcode
            </Button>
            <Button type="button" onClick={onClose} disabled={savingId != null}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AddSkuBarcodeDialog
        open={addOpen}
        skuId={skuId}
        unitsPerPurchaseUnit={unitsPerPurchaseUnit}
        purchaseUnitName={purchaseUnitName}
        onClose={() => setAddOpen(false)}
        onAdded={() => {
          void refreshFromStore();
        }}
      />
    </>
  );
}
