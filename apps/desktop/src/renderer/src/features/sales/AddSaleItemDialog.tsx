import { useEffect, useRef, useState } from "react";
import { usePickedRows } from "@renderer/lib/use-picked-rows";
import { formatMoney, formatSkuVariantSizeLabel } from "@blackbox/shared";
import type { SkuSearchResult } from "@blackbox/shared";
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
import {
  loadPosAvailableForSale,
  loadSkuProfile,
  loadSkuSearch,
  lookupSkuByBarcode,
} from "@renderer/lib/local-db/entity-source";
import { barcodeScanInputProps, useBarcodeScanTarget } from "@renderer/lib/barcode-scan";
import { useSyncDataVersion } from "@renderer/lib/sync/sync-status";
import {
  KEYBOARD_HINT_PICK_ROWS,
  KeyboardHints,
} from "@renderer/components/keyboard-hints";
import { ListPickFocusable, ListPickRow } from "@renderer/components/list-table-row";

async function withExactBarcodeQty(
  rows: SkuSearchResult[],
  query: string,
  saleMode: boolean,
): Promise<SkuSearchResult[]> {
  if (!saleMode) return rows;
  const code = query.trim();
  if (!code) return rows;
  const match = await lookupSkuByBarcode(code);
  if (!match) return rows;
  const multiplier = match.scannedQuantityMultiplier ?? 1;
  return rows.map((row) =>
    row.id === match.id
      ? {
          ...row,
          barcode: code,
          scannedQuantityMultiplier: multiplier,
        }
      : row,
  );
}

function saleQtyForRow(row: SkuSearchResult): number {
  return row.scannedQuantityMultiplier ?? 1;
}

function skuUnitSalePrice(row: SkuSearchResult): number {
  const sellingPrice = row.sellingPrice ?? 0;
  if (sellingPrice > 0) return sellingPrice;
  const perBox = row.sellingPricePerPurchaseUnit;
  const units =
    (row.unitsPerPurchaseUnit ?? 1) > 0 ? (row.unitsPerPurchaseUnit ?? 1) : 1;
  if (perBox != null && perBox > 0 && units > 1) {
    return Math.round((perBox / units) * 10000) / 10000;
  }
  return sellingPrice;
}

export function AddSaleItemDialog({
  open,
  warehouseId,
  excludeDraftSaleId,
  onClose,
  onAddMany,
  mode = "sale",
}: {
  open: boolean;
  warehouseId: string;
  excludeDraftSaleId?: string | null;
  onClose: () => void;
  onAddMany: (rows: SkuSearchResult[]) => void;
  /** "foc": items are added free of cost (qty 0, FOC 1), not billed. */
  mode?: "sale" | "foc";
}) {
  const isFocMode = mode === "foc";
  const dataVersion = useSyncDataVersion();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SkuSearchResult[]>([]);
  const [resultsQuery, setResultsQuery] = useState("");
  const [posBalanceBySkuId, setPosBalanceBySkuId] = useState<Map<string, number>>(
    new Map(),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // Keep the POS balance seen at pick time for rows from earlier searches.
  const pickedRows = usePickedRows(results, selectedIds, (row) => {
    const balance = posBalanceBySkuId.get(row.id);
    return balance == null ? null : { ...row, quantityAvailable: balance };
  });
  const [confirming, setConfirming] = useState(false);
  const queryRef = useRef<HTMLInputElement>(null);
  const confirmingRef = useRef(false);
  const searchEnterRef = useRef(false);

  useBarcodeScanTarget({
    kind: "search",
    layer: "dialog",
    enabled: open,
    inputRef: queryRef,
    onScan: setQuery,
  });

  useEffect(() => {
    if (!open || !warehouseId) return;
    const requested = query.trim();
    let cancelled = false;
    const t = setTimeout(() => {
      void loadSkuSearch(requested, warehouseId)
        .then((rows) => withExactBarcodeQty(rows, requested, !isFocMode))
        .then((rows) => {
          if (cancelled) return;
          setResults(rows);
          setResultsQuery(requested);
        })
        .catch(() => {
          if (cancelled) return;
          setResults([]);
          setResultsQuery(requested);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, open, warehouseId, isFocMode, dataVersion]);

  useEffect(() => {
    const q = query.trim();
    if (!q || resultsQuery !== q || results.length !== 1) return;
    const row = results[0];
    if (!row || !posBalanceBySkuId.has(row.id)) return;
    const qty = posBalanceBySkuId.get(row.id) ?? 0;
    const needed = isFocMode ? 1 : saleQtyForRow(row);
    if (qty < needed) return;
    setSelectedIds((prev) => (prev.includes(row.id) ? prev : [...prev, row.id]));
  }, [query, resultsQuery, results, posBalanceBySkuId, isFocMode]);

  useEffect(() => {
    if (!open || !warehouseId || results.length === 0) {
      setPosBalanceBySkuId(new Map());
      return;
    }
    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        results.map(async (row) => {
          const qty = await loadPosAvailableForSale(
            warehouseId,
            row.id,
            excludeDraftSaleId,
          );
          return [row.id, qty] as const;
        }),
      );
      if (!cancelled) {
        setPosBalanceBySkuId(new Map(entries));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, warehouseId, results, excludeDraftSaleId, dataVersion]);

  function reset() {
    setQuery("");
    setResults([]);
    setResultsQuery("");
    setPosBalanceBySkuId(new Map());
    setSelectedIds([]);
    setConfirming(false);
  }

  function posBalance(row: SkuSearchResult): number {
    return posBalanceBySkuId.get(row.id) ?? 0;
  }

  function isUnavailable(row: SkuSearchResult): boolean {
    const balance = posBalance(row);
    if (isFocMode) return balance <= 0;
    return balance < saleQtyForRow(row);
  }

  function toggle(id: string) {
    const row = results.find((r) => r.id === id);
    if (!row || isUnavailable(row)) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function commitRows(chosen: SkuSearchResult[]) {
    if (chosen.length === 0 || confirmingRef.current) return;
    confirmingRef.current = true;
    setConfirming(true);
    try {
      const rows = await Promise.all(
        chosen.map(async (row) => {
          const qty =
            posBalanceBySkuId.get(row.id) ?? row.quantityAvailable;
          const profile = await loadSkuProfile(row.id);
          return {
            ...row,
            quantityAvailable: qty,
            sellingPrice: profile.sku.sellingPrice,
            sellingPricePerPurchaseUnit: profile.sku.sellingPricePerPurchaseUnit,
            unitsPerPurchaseUnit: profile.sku.unitsPerPurchaseUnit,
            costPrice: profile.sku.costPrice,
            gstPercent: profile.sku.gstPercent,
            saleDiscountPercent: profile.sku.saleDiscountPercent,
            hsCode: profile.sku.hsCode,
          } satisfies SkuSearchResult;
        }),
      );
      onAddMany(rows);
      reset();
      onClose();
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
  }

  async function onConfirm() {
    const chosen = pickedRows(isUnavailable);
    await commitRows(chosen);
  }

  async function addExactSearchHit(searchText: string) {
    const q = searchText.trim();
    if (!q || confirmingRef.current || searchEnterRef.current) return;
    searchEnterRef.current = true;
    try {
      let rows = results;
      if (resultsQuery !== q) {
        try {
          rows = await withExactBarcodeQty(
            await loadSkuSearch(q, warehouseId),
            q,
            !isFocMode,
          );
        } catch {
          rows = [];
        }
        setResults(rows);
        setResultsQuery(q);
      }
      if (rows.length !== 1) return;
      const row = rows[0];
      if (!row) return;
      let qty = posBalanceBySkuId.get(row.id);
      if (qty == null) {
        qty = await loadPosAvailableForSale(
          warehouseId,
          row.id,
          excludeDraftSaleId,
        );
      }
      if (isFocMode && qty <= 0) return;
      setSelectedIds([row.id]);
      await commitRows([{ ...row, quantityAvailable: qty }]);
    } finally {
      searchEnterRef.current = false;
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent className="fixed top-1/2 left-1/2 max-h-[85vh] w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isFocMode ? "Add FOC items" : "Add items"}</DialogTitle>
        </DialogHeader>

        <p className="text-muted-foreground text-sm">
          {isFocMode
            ? "Items are given free; nothing is added to the bill total, but FOC qty is deducted from POS floor stock. Only items with POS floor balance can be given."
            : "Search by product name, SKU code, or barcode. Only items with POS floor balance can be sold."}
        </p>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Search product / SKU</Label>
            <Input
              ref={queryRef}
              {...barcodeScanInputProps()}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                void addExactSearchHit(event.currentTarget.value);
              }}
              placeholder="Product, SKU or barcode…"
              autoFocus
            />
          </div>
          <ul className="border-border max-h-72 divide-y overflow-y-auto rounded-md border">
            {results.length === 0 ? (
              <li className="text-muted-foreground px-3 py-4 text-sm">
                No matching SKUs.
              </li>
            ) : (
              results.map((r) => {
                const balance = posBalance(r);
                const balancePending =
                  !posBalanceBySkuId.has(r.id) && results.length > 0;
                const unavailable = !balancePending && isUnavailable(r);
                const disabled = unavailable || balancePending;
                const checked = selectedIds.includes(r.id);
                return (
                  <ListPickRow
                    key={r.id}
                    disabled={disabled}
                    onActivate={() => toggle(r.id)}
                    className="flex items-start gap-3 px-3 py-2 text-sm"
                  >
                    <ListPickFocusable>
                      <input
                        type="checkbox"
                        className="pointer-events-none mt-1"
                        checked={checked}
                        disabled={disabled}
                        readOnly
                      />
                    </ListPickFocusable>
                    <span className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">
                          {formatSkuVariantSizeLabel({
                            productName: r.productName,
                            variantName: r.variantName,
                            sizeValue: r.sizeValue,
                            sizeUnit: r.sizeUnit,
                          })}
                        </span>
                        {balancePending ? (
                          <span className="text-muted-foreground ml-2 text-xs">
                            Checking…
                          </span>
                        ) : unavailable ? (
                          <span className="text-muted-foreground ml-2 text-xs">
                            {balance <= 0
                              ? "No POS balance"
                              : "This qty is not available"}
                          </span>
                        ) : null}
                        <span className="text-muted-foreground block">
                          {r.sku}
                          {r.barcode ? ` · ${r.barcode}` : ""}
                          {!isFocMode && r.scannedQuantityMultiplier != null
                            ? ` · Qty ${r.scannedQuantityMultiplier}`
                            : ""}
                        </span>
                        {!balancePending && !unavailable ? (
                          <span className="text-muted-foreground block tabular-nums">
                            POS balance {balance.toLocaleString()}
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-right text-base font-semibold tabular-nums">
                       price : {formatMoney(skuUnitSalePrice(r))}
                      </span>
                    </span>
                  </ListPickRow>
                );
              })
            )}
          </ul>
          <KeyboardHints hints={[KEYBOARD_HINT_PICK_ROWS]} />
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              reset();
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={selectedIds.length === 0 || confirming}
            onClick={() => void onConfirm()}
          >
            {confirming
              ? "Adding…"
              : isFocMode
                ? selectedIds.length > 1
                  ? `Add ${selectedIds.length} as FOC`
                  : "Add as FOC"
                : selectedIds.length > 1
                  ? `Add ${selectedIds.length} items`
                  : "Add item"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
