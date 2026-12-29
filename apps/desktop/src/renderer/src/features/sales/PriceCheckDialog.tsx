import { useCallback, useEffect, useRef, useState } from "react";
import type { SkuSearchResult } from "@blackbox/shared";
import {
  formatMoney,
  formatSkuVariantSizeLabel,
  lineTotalAfterDiscount,
  splitInclusiveGst,
} from "@blackbox/shared";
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
import {
  barcodeScanInputProps,
  resetBarcodeWedge,
  useBarcodeScanTarget,
} from "@renderer/lib/barcode-scan";
import { loadSkuByBarcode } from "@renderer/lib/local-db/entity-source";
import { releaseStuckModalState } from "@renderer/lib/release-stuck-modal-state";

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function skuUnitSalePrice(row: SkuSearchResult): number {
  const sellingPrice = row.sellingPrice ?? 0;
  if (sellingPrice > 0) return sellingPrice;
  const perBox = row.sellingPricePerPurchaseUnit;
  const units =
    (row.unitsPerPurchaseUnit ?? 1) > 0 ? (row.unitsPerPurchaseUnit ?? 1) : 1;
  if (perBox != null && perBox > 0 && units > 1) {
    return round4(perBox / units);
  }
  return sellingPrice;
}

type PriceCheckResult = {
  name: string;
  sku: string;
  barcode: string | null | undefined;
  qty: number;
  unitPrice: number;
  discountPercent: number;
  gstPercent: number;
  exGstUnit: number;
  gstAmount: number;
  inclusiveTotal: number;
};

function buildResult(row: SkuSearchResult): PriceCheckResult {
  const qty = row.scannedQuantityMultiplier ?? 1;
  const unitPrice = skuUnitSalePrice(row);
  const discountPercent = row.saleDiscountPercent ?? 0;
  const gstPercent = row.gstPercent ?? 0;
  const inclusiveTotal = lineTotalAfterDiscount(qty, unitPrice, discountPercent);
  const { exGst, gstAmount } = splitInclusiveGst(inclusiveTotal, gstPercent);
  const exGstUnit = qty > 0 ? round4(exGst / qty) : round4(exGst);
  return {
    name: formatSkuVariantSizeLabel({
      productName: row.productName,
      variantName: row.variantName,
      sizeValue: row.sizeValue,
      sizeUnit: row.sizeUnit,
    }),
    sku: row.sku,
    barcode: row.barcode,
    qty,
    unitPrice,
    discountPercent,
    gstPercent,
    exGstUnit,
    gstAmount,
    inclusiveTotal,
  };
}

export function PriceCheckDialog({
  open,
  warehouseId,
  onClose,
}: {
  open: boolean;
  warehouseId: string;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PriceCheckResult | null>(null);

  const focusBarcodeField = useCallback(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    });
  }, []);

  useEffect(() => {
    if (!open) {
      resetBarcodeWedge();
      setDraft("");
      setError(null);
      setResult(null);
      setBusy(false);
      return;
    }
    focusBarcodeField();
  }, [open, focusBarcodeField]);

  useEffect(() => {
    if (!open || busy) return;
    focusBarcodeField();
  }, [open, busy, result, error, focusBarcodeField]);

  function handleOpenChange(next: boolean): void {
    if (!next) {
      resetBarcodeWedge();
      releaseStuckModalState();
      onClose();
    }
  }

  async function handleComplete(code: string): Promise<void> {
    if (busy) return;
    const trimmed = code.trim();
    if (!trimmed) return;
    if (!warehouseId) {
      setError("No warehouse configured.");
      setDraft("");
      focusBarcodeField();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const row = await loadSkuByBarcode(trimmed, warehouseId);
      setResult(buildResult(row));
      setDraft("");
    } catch (err: unknown) {
      setResult(null);
      setError(getApiErrorMessage(err, "SKU not found for barcode"));
      setDraft("");
    } finally {
      setBusy(false);
      focusBarcodeField();
    }
  }

  useBarcodeScanTarget({
    kind: "barcode",
    layer: "dialog",
    enabled: open,
    inputRef,
    onScan: setDraft,
    onComplete: (code) => {
      void handleComplete(code);
    },
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="fixed top-1/2 left-1/2 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          focusBarcodeField();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Price check</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <p className="text-muted-foreground text-sm">
            Scan or type a barcode to see the selling price for that scan. This
            does not add items to the bill.
          </p>

          <div className="space-y-2">
            <Label htmlFor="priceCheckBarcode">Barcode</Label>
            <Input
              id="priceCheckBarcode"
              ref={inputRef}
              {...barcodeScanInputProps()}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                e.stopPropagation();
                void handleComplete(draft);
              }}
              placeholder="Scan or type barcode"
              autoComplete="off"
              aria-busy={busy}
            />
            {busy ? (
              <p className="text-muted-foreground text-xs">Looking up…</p>
            ) : null}
          </div>

          {error ? (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          ) : null}

          {result ? (
            <div className="border-border space-y-2 rounded-lg border bg-muted/30 p-4 text-sm">
              <p className="text-base font-semibold">{result.name}</p>
              <p className="text-muted-foreground text-xs">
                {result.sku}
                {result.barcode ? ` · ${result.barcode}` : ""}
              </p>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1 tabular-nums">
                <dt className="text-muted-foreground">Qty this scan</dt>
                <dd className="text-right font-medium">
                  {result.qty.toLocaleString()}
                </dd>
                <dt className="text-muted-foreground">Unit price</dt>
                <dd className="text-right">{formatMoney(result.unitPrice)}</dd>
                {result.discountPercent > 0 ? (
                  <>
                    <dt className="text-muted-foreground">Sale discount</dt>
                    <dd className="text-right">{result.discountPercent}%</dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">Ex-GST unit</dt>
                <dd className="text-right">{formatMoney(result.exGstUnit)}</dd>
                <dt className="text-muted-foreground">
                  GST ({result.gstPercent}%)
                </dt>
                <dd className="text-right">{formatMoney(result.gstAmount)}</dd>
                <dt className="font-medium">Total this scan</dt>
                <dd className="text-right text-base font-semibold">
                  {formatMoney(result.inclusiveTotal)}
                </dd>
              </dl>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handleOpenChange(false)}
          >
            Close
          </Button>
          <Button
            type="button"
            disabled={busy || !draft.trim()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleComplete(draft)}
          >
            {busy ? "Working…" : "Look up"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}