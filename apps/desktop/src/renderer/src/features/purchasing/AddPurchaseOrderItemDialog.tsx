import { useEffect, useMemo, useRef, useState } from "react";
import { usePickedRows } from "@renderer/lib/use-picked-rows";
import { formatMoney } from "@blackbox/shared";
import type { OrderUnit, VendorSku } from "@blackbox/shared";
import {
  lineTotalForPurchase,
  normalizeUnitsPerPurchaseUnit,
  poAllowsOrderUnitChoice,
  toDisplayQuantity,
  toPurchaseQuantity,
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
import { loadVendorSkus } from "@renderer/lib/local-db/entity-source";
import { barcodeScanInputProps, useBarcodeScanTarget } from "@renderer/lib/barcode-scan";
import { useSyncDataVersion } from "@renderer/lib/sync/sync-status";
import {
  KEYBOARD_HINT_PICK_ROWS,
  KeyboardHints,
} from "@renderer/components/keyboard-hints";
import { ListPickFocusable, ListPickRow } from "@renderer/components/list-table-row";

export type DraftPoLine = {
  productSkuId: string;
  vendorSkuId: string;
  productName: string;
  variantName: string;
  sku: string;
  purchaseUnitId: string | null;
  purchaseUnitName: string | null;
  purchaseUnitAbbreviation?: string | null;
  baseUnitName: string | null;
  unitsPerPurchaseUnit: number;
  orderUnit: OrderUnit;
  purchasePrice: number;
  quantityAvailable: number;
  quantity: number;
  unitCost: number;
  minimumOrderQuantity: number;
  lineTotal: number;
};

export function recomputePoLine(
  line: DraftPoLine,
  patch: Partial<DraftPoLine> = {},
): DraftPoLine {
  const next = { ...line, ...patch };
  const pricing = lineTotalForPurchase({
    displayQuantity: next.quantity,
    purchasePrice: next.purchasePrice,
    unitsPerPurchaseUnit: next.unitsPerPurchaseUnit,
    orderUnit: next.orderUnit,
  });
  return {
    ...next,
    unitCost: pricing.displayUnitCost,
    lineTotal: pricing.lineTotal,
  };
}

export function vendorSkuPoChoiceInput(row: VendorSku): {
  purchaseUnitName?: string | null;
  purchaseUnitAbbreviation?: string | null;
} {
  return {
    purchaseUnitName: row.purchaseUnitName,
    purchaseUnitAbbreviation: row.purchaseUnitAbbreviation ?? null,
  };
}

export function defaultOrderUnitForVendorSku(row: VendorSku): OrderUnit {
  return poAllowsOrderUnitChoice(vendorSkuPoChoiceInput(row)) ? "box" : "pc";
}

export function refreshPoLinesWithVendorSkus(
  lines: DraftPoLine[],
  vendorSkus: VendorSku[],
): DraftPoLine[] {
  const bySku = new Map(vendorSkus.map((r) => [r.productSkuId, r]));
  return lines.map((line) => {
    const row = bySku.get(line.productSkuId);
    return row ? mergePoLineWithVendorSku(line, row) : line;
  });
}

export function mergePoLineWithVendorSku(
  line: DraftPoLine,
  row: VendorSku,
): DraftPoLine {
  const choice = vendorSkuPoChoiceInput(row);
  const newUnits = normalizeUnitsPerPurchaseUnit(row.unitsPerPurchaseUnit, {
    name: row.purchaseUnitName,
    abbreviation: row.purchaseUnitAbbreviation,
  });
  const purchaseQty = toPurchaseQuantity(
    line.quantity,
    line.orderUnit,
    line.unitsPerPurchaseUnit,
  );
  let orderUnit = line.orderUnit;
  if (!poAllowsOrderUnitChoice(choice)) {
    orderUnit = "pc";
  }
  const quantity = toDisplayQuantity(purchaseQty, orderUnit, newUnits);
  return recomputePoLine(line, {
    vendorSkuId: row.id,
    purchaseUnitId: row.purchaseUnitId,
    purchaseUnitName: row.purchaseUnitName,
    purchaseUnitAbbreviation: row.purchaseUnitAbbreviation ?? null,
    baseUnitName: row.baseUnitName ?? null,
    unitsPerPurchaseUnit: newUnits,
    purchasePrice: row.purchasePrice,
    minimumOrderQuantity: row.minimumOrderQuantity,
    quantityAvailable: row.quantityAvailable ?? line.quantityAvailable,
    orderUnit,
    quantity,
  });
}

export function toDraftPoLine(row: VendorSku): DraftPoLine {
  const unitsPerPurchaseUnit = normalizeUnitsPerPurchaseUnit(
    row.unitsPerPurchaseUnit,
    {
      name: row.purchaseUnitName,
      abbreviation: row.purchaseUnitAbbreviation,
    },
  );
  return recomputePoLine({
    productSkuId: row.productSkuId,
    vendorSkuId: row.id,
    productName: row.productName,
    variantName: row.variantName,
    sku: row.sku,
    purchaseUnitId: row.purchaseUnitId,
    purchaseUnitName: row.purchaseUnitName,
    purchaseUnitAbbreviation: row.purchaseUnitAbbreviation ?? null,
    baseUnitName: row.baseUnitName ?? null,
    unitsPerPurchaseUnit,
    orderUnit: defaultOrderUnitForVendorSku(row),
    purchasePrice: row.purchasePrice,
    quantityAvailable: row.quantityAvailable ?? 0,
    quantity: 0,
    unitCost: row.purchasePrice,
    minimumOrderQuantity: row.minimumOrderQuantity,
    lineTotal: 0,
  });
}

function isDisabled(row: VendorSku, existingSkuIds: string[]): boolean {
  return existingSkuIds.includes(row.productSkuId);
}

export function AddPurchaseOrderItemDialog({
  open,
  vendorId,
  warehouseId,
  existingSkuIds,
  onClose,
  onAddMany,
}: {
  open: boolean;
  vendorId: string;
  warehouseId: string;
  existingSkuIds: string[];
  onClose: () => void;
  onAddMany: (lines: DraftPoLine[]) => void;
}) {
  const dataVersion = useSyncDataVersion();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<VendorSku[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const pickedRows = usePickedRows(results, selectedIds);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const queryRef = useRef<HTMLInputElement>(null);

  useBarcodeScanTarget({
    kind: "search",
    layer: "dialog",
    enabled: open,
    inputRef: queryRef,
    onScan: setQuery,
  });

  useEffect(() => {
    if (!open || !vendorId || !warehouseId) return;
    let cancelled = false;
    const t = setTimeout(() => {
      void loadVendorSkus(vendorId, query, warehouseId)
        .then((rows) => {
          if (!cancelled) setResults(rows);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, open, vendorId, warehouseId, dataVersion]);

  function rowDisabled(row: VendorSku): boolean {
    return isDisabled(row, existingSkuIds);
  }

  const selectableIds = useMemo(
    () =>
      results
        .filter((r) => !existingSkuIds.includes(r.productSkuId))
        .map((r) => r.id),
    [results, existingSkuIds],
  );

  const allSelected =
    selectableIds.length > 0 &&
    selectableIds.every((id) => selectedIds.includes(id));
  const someSelected = selectableIds.some((id) => selectedIds.includes(id));

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected && !allSelected;
    }
  }, [someSelected, allSelected]);

  function reset() {
    setQuery("");
    setResults([]);
    setSelectedIds([]);
  }

  function toggle(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !selectableIds.includes(id)));
      return;
    }
    setSelectedIds((prev) => [...new Set([...prev, ...selectableIds])]);
  }

  function onConfirm() {
    const chosen = pickedRows(rowDisabled);
    if (chosen.length === 0) return;
    onAddMany(chosen.map(toDraftPoLine));
    reset();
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
          <DialogTitle>Add Items</DialogTitle>
        </DialogHeader>

        <p className="text-muted-foreground text-sm">
          Select one or more SKUs supplied by this vendor. They are added with
          quantity 0 — enter quantities in the order items table.
        </p>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Search SKUs supplied by this vendor</Label>
            <Input
              ref={queryRef}
              {...barcodeScanInputProps()}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Product, SKU or barcode…"
              autoFocus
            />
          </div>
          <ul className="border-border max-h-72 divide-y overflow-y-auto rounded-md border">
            {results.length === 0 ? (
              <li className="text-muted-foreground px-3 py-4 text-sm">
                No matching SKUs for this vendor.
              </li>
            ) : (
              <>
                <ListPickRow
                  disabled={selectableIds.length === 0}
                  onActivate={toggleSelectAll}
                  className="flex items-center gap-3 px-3 py-2 text-sm"
                >
                  <ListPickFocusable>
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      className="pointer-events-none mt-0.5"
                      checked={allSelected}
                      disabled={selectableIds.length === 0}
                      readOnly
                    />
                  </ListPickFocusable>
                  <span className="font-medium">Select all</span>
                  <span className="text-muted-foreground text-xs">
                    {selectableIds.length} SKUs
                  </span>
                </ListPickRow>
                {results.map((r) => {
                  const added = existingSkuIds.includes(r.productSkuId);
                  const disabled = rowDisabled(r);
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
                      <span className="flex-1">
                        <span className="font-medium">{r.productName}</span>
                        {added ? (
                          <span className="text-muted-foreground ml-2 text-xs">
                            Added
                          </span>
                        ) : null}
                        <span className="text-muted-foreground block">
                          {r.variantName || "—"} · {r.sku}
                          {r.barcode ? ` · ${r.barcode}` : ""}
                        </span>
                        <span className="text-muted-foreground block tabular-nums">
                          Cost {formatMoney(r.purchasePrice)} ·{" "}
                          {r.purchaseUnitName || "—"} · MOQ{" "}
                          {r.minimumOrderQuantity} · Available{" "}
                          {(r.quantityAvailable ?? 0).toLocaleString()}
                        </span>
                      </span>
                    </ListPickRow>
                  );
                })}
              </>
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
            disabled={selectedIds.length === 0}
            onClick={onConfirm}
          >
            {selectedIds.length > 1
              ? `Add ${selectedIds.length} items`
              : "Add item"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
