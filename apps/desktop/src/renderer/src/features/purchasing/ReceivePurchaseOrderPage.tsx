import { useEffect, useMemo, useRef, useState } from "react";
import { businessDateIso, formatMoney } from "@blackbox/shared";
import { useNavigate, useParams } from "react-router-dom";
import type {
  GoodsReceiptDetail,
  GoodsReceiptReturnAdjustment,
  PendingVendorReturnLine,
  PurchaseOrderDetail,
  ReceivingDraft,
  ReceivingLineDraft,
  SkuBarcode,
  VendorReturnSettlement,
  VendorSku,
} from "@blackbox/shared";
import {
  buildReceivedAtIso,
  formatPoOrderQuantity,
  goodsReceiptCostCharges,
  goodsReceiptCostCredits,
  goodsReceiptGrandTotal,
  goodsReceiptLineTotalForDisplay,
  landedUnitByQuantity,
  poOrderUnitLabel,
  roundMoney4,
  toPurchaseQuantity,
  VENDOR_RETURN_REASON_LABELS,
  expenseExceedsDrawer,
  expenseOverDrawerMessage,
} from "@blackbox/shared";
import { FORM_GRID } from "@renderer/lib/form-layout";
import { Button } from "@blackbox/ui/button";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";
import { ConfirmDialog } from "@renderer/components/confirm-dialog";
import {
  KEYBOARD_HINT_ENTER,
  KEYBOARD_HINT_SAVE,
  KeyboardHints,
} from "@renderer/components/keyboard-hints";
import {
  FormEnterNav,
  formSelectPickerProps,
} from "@renderer/components/form-enter-nav";
import { usePageKeyboard } from "@renderer/lib/use-page-keyboard";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import { logActivityEvent } from "@renderer/lib/api/activity-logs";
import { goodsReceiptsApi } from "@renderer/lib/api/goods-receipts";
import { purchaseOrdersApi } from "@renderer/lib/api/purchase-orders";
import { syncNow } from "@renderer/lib/sync/sync-status";
import { commitLocalChange, isDeviceBound } from "@renderer/lib/local-db/local-write";
import { loadPendingVendorReturns, loadPurchaseOrder, loadReceivingDraft, loadVendorReturn } from "@renderer/lib/local-db/entity-source";
import { allocateReceiptNumber } from "@renderer/lib/document-numbers";
import { useSession } from "@renderer/lib/session/context";
import { canPayVendorOnGoodsReceipt } from "@renderer/lib/sales-access";
import { AddSkuBarcodeDialog } from "@renderer/features/skus/AddSkuBarcodeDialog";
import { skusApi } from "@renderer/lib/api/skus";
import { UpdateVendorSkuPriceDialog } from "./UpdateVendorSkuPriceDialog";
import { notify, useNotifyError } from "@blackbox/ui/notify";

type DraftLine = ReceivingLineDraft & {
  receiveQuantity: number;
  bonusQuantity: number;
  receivingUnitCost: number;
  discountPercent: number;
  saleTax: number;
  advTax: number;
  gst: number;
  originalPoUnitCost: number;
  originalSellingPrice: number;
};

function lineTaxTotal(line: DraftLine): number {
  return goodsReceiptLineTotalForDisplay({
    displayQuantity: line.receiveQuantity,
    receivingUnitCost: line.receivingUnitCost,
    unitsPerPurchaseUnit: line.unitsPerPurchaseUnit,
    orderUnit: line.orderUnit,
    discountPercent: line.discountPercent,
    saleTax: line.saleTax,
    advTax: line.advTax,
    gst: line.gst,
  });
}

function costChanged(line: DraftLine): boolean {
  return line.receivingUnitCost !== line.originalPoUnitCost;
}

function saleChanged(line: DraftLine): boolean {
  return line.currentSellingPrice !== line.originalSellingPrice;
}

function pricesChanged(line: DraftLine): boolean {
  return costChanged(line) || saleChanged(line);
}

function formatReceiveBarcodes(barcodes: SkuBarcode[] | undefined): string {
  if (!barcodes?.length) return "—";
  return barcodes
    .map((row) =>
      row.quantityMultiplier !== 1
        ? `${row.barcode} (×${row.quantityMultiplier})`
        : row.barcode,
    )
    .join(" · ");
}

function receivePurchaseQty(line: DraftLine): number {
  return toPurchaseQuantity(
    line.receiveQuantity,
    line.orderUnit ?? "box",
    line.unitsPerPurchaseUnit,
  );
}

async function buildReceivedPurchaseOrderPayload(
  id: string,
  header: Omit<ReceivingDraft, "items">,
  lines: DraftLine[],
): Promise<Record<string, unknown>> {
  const headerOnly = {
    id,
    poNumber: header.poNumber,
    vendorId: header.vendorId,
    vendorName: header.vendorName,
    warehouseId: header.warehouseId,
    warehouseName: header.warehouseName,
    status: "RECEIVED" as const,
  };
  try {
    const po = await loadPurchaseOrder(id);
    const items = po.items.map((item) => {
      const line = lines.find((l) => l.purchaseOrderItemId === item.id);
      if (!line) return item;
      const unitCost = line.receivingUnitCost;
      const lineTotal = roundMoney4(
        item.quantity * unitCost - item.discount + item.tax,
      );
      return { ...item, unitCost, lineTotal };
    });
    const subtotal = roundMoney4(
      items.reduce((sum, item) => sum + item.lineTotal, 0),
    );
    const total = roundMoney4(
      subtotal - po.discount + po.tax + po.otherCharges,
    );
    const updated: PurchaseOrderDetail = {
      ...po,
      status: "RECEIVED",
      items,
      subtotal,
      total,
    };
    return updated as unknown as Record<string, unknown>;
  } catch {
    return headerOnly;
  }
}

async function persistReceivePriceChangesLocal(
  header: Omit<ReceivingDraft, "items">,
  lines: DraftLine[],
  skuIdsWithProductUpsert: Set<string>,
): Promise<void> {
  for (const line of lines) {
    if (line.vendorSkuId && costChanged(line)) {
      const existing = await window.blackbox?.localDb?.getVendorSku(
        line.vendorSkuId,
      );
      const row: VendorSku = {
        id: line.vendorSkuId,
        vendorId: header.vendorId,
        productSkuId: line.productSkuId,
        vendorSkuCode: line.vendorSkuCode,
        purchasePrice: line.receivingUnitCost,
        purchaseUnitId: line.purchaseUnitId,
        purchaseUnitName: line.purchaseUnitName,
        unitsPerPurchaseUnit: line.unitsPerPurchaseUnit,
        minimumOrderQuantity: existing?.minimumOrderQuantity ?? 1,
        leadTimeDays: existing?.leadTimeDays ?? 0,
        isPreferred: existing?.isPreferred ?? false,
        status: existing?.status ?? "active",
        notes: existing?.notes ?? "",
        productName: existing?.productName || line.productName,
        variantName: existing?.variantName || line.variantName,
        sku: existing?.sku || line.sku,
        barcode: existing?.barcode ?? null,
      };
      await commitLocalChange({
        entityType: "vendor_sku",
        entityId: line.vendorSkuId,
        operation: "UPSERT",
        payload: { ...existing, ...row } as unknown as Record<string, unknown>,
      });
    }
    if (
      saleChanged(line) &&
      !skuIdsWithProductUpsert.has(line.productSkuId)
    ) {
      const sku = await window.blackbox?.localDb?.getSku(line.productSkuId);
      if (!sku) continue;
      await commitLocalChange({
        entityType: "product_sku",
        entityId: line.productSkuId,
        operation: "UPSERT",
        payload: {
          ...sku,
          sellingPrice: line.currentSellingPrice,
        },
      });
    }
  }
}

type ReturnSettlementChoice = "" | VendorReturnSettlement;

function buildReturnAdjustments(
  pending: PendingVendorReturnLine[],
  settlements: Record<string, ReturnSettlementChoice>,
): GoodsReceiptReturnAdjustment[] {
  return pending
    .map((line) => {
      const settlement = settlements[line.vendorReturnItemId] ?? "";
      if (settlement !== "CASHBACK" && settlement !== "REPLACE") return null;
      return {
        vendorReturnItemId: line.vendorReturnItemId,
        settlement,
      };
    })
    .filter((row): row is GoodsReceiptReturnAdjustment => row != null);
}

async function persistReturnSettlementsLocal(
  receiptId: string,
  receiptNumber: string,
  warehouseId: string,
  warehouseName: string,
  pending: PendingVendorReturnLine[],
  settlements: Record<string, ReturnSettlementChoice>,
  now: string,
): Promise<void> {
  const touchedReturnIds = new Set<string>();

  for (const line of pending) {
    const choice = settlements[line.vendorReturnItemId] ?? "";
    if (choice !== "CASHBACK" && choice !== "REPLACE") continue;
    touchedReturnIds.add(line.vendorReturnId);

    if (choice !== "REPLACE") continue;
    const stockDelta = line.quantity;
    if (!(stockDelta > 0)) continue;
    const movementId = crypto.randomUUID();
    const avg = await window.blackbox?.localDb?.applyPurchaseAvgCost(
      line.productSkuId,
      stockDelta,
      line.unitCost,
      line.unitsPerPurchaseUnit,
    );
    if (avg) {
      await commitLocalChange({
        entityType: "product_sku",
        entityId: line.productSkuId,
        operation: "UPSERT",
        payload: {
          ...avg.sku,
          costPrice: avg.avgCost,
        },
      });
    }
    await commitLocalChange({
      entityType: "inventory_movement",
      entityId: movementId,
      operation: "EVENT",
      payload: {
        id: movementId,
        productSkuId: line.productSkuId,
        sku: line.sku,
        variantName: line.variantName,
        warehouseId,
        warehouseName,
        movementType: "PURCHASE_RECEIPT",
        quantity: stockDelta,
        delta: stockDelta,
        referenceType: "goods_receipt",
        referenceId: receiptId,
        reason: `Replace ${receiptNumber}`,
        createdAt: now,
      },
    });
  }

  for (const returnId of touchedReturnIds) {
    const detail = await loadVendorReturn(returnId);
    const updatedItems = detail.items.map((item) => {
      const choice = settlements[item.id] ?? "";
      if (choice !== "CASHBACK" && choice !== "REPLACE") return item;
      return {
        ...item,
        settlement: choice,
        goodsReceiptId: receiptId,
      };
    });
    const allSettled = updatedItems.every((item) => item.settlement != null);
    await commitLocalChange({
      entityType: "vendor_return",
      entityId: returnId,
      operation: "UPSERT",
      payload: {
        ...detail,
        items: updatedItems,
        status: allSettled ? "SETTLED" : detail.status,
        updatedAt: now,
      } as unknown as Record<string, unknown>,
    });
  }
}

function todayIso(): string {
  return businessDateIso();
}

export function ReceivePurchaseOrderPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useSession();
  const canPayOnReceive = canPayVendorOnGoodsReceipt(user?.permissions ?? []);
  const [ownerCashBalance, setOwnerCashBalance] = useState(0);

  const [header, setHeader] = useState<Omit<ReceivingDraft, "items"> | null>(
    null,
  );
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [voucherNumber, setVoucherNumber] = useState("");
  const [saleTax, setSaleTax] = useState("0");
  const [advTax, setAdvTax] = useState("0");
  const [gst, setGst] = useState("0");
  const [incentive, setIncentive] = useState("0");
  const [shelfRent, setShelfRent] = useState("0");
  const [discount, setDiscount] = useState("0");
  const [paidInput, setPaidInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [priceEdit, setPriceEdit] = useState<{
    productLabel: string;
    currentPrice: number;
    currentSellingPrice: number;
    purchaseOrderItemId: string;
    purchaseUnitName: string | null;
    unitsPerPurchaseUnit: number;
    gstPercent: number;
  } | null>(null);
  const [barcodeEdit, setBarcodeEdit] = useState<{
    productSkuId: string;
    productLabel: string;
    purchaseOrderItemId: string;
    purchaseUnitName: string | null;
    unitsPerPurchaseUnit: number;
  } | null>(null);

  const [pendingReturns, setPendingReturns] = useState<
    PendingVendorReturnLine[]
  >([]);
  const [returnSettlements, setReturnSettlements] = useState<
    Record<string, ReturnSettlementChoice>
  >({});
  const firstReceiveQtyRef = useRef<HTMLInputElement>(null);
  const firstSettlementRef = useRef<HTMLSelectElement>(null);
  const submitErrorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!error || !header) return;
    submitErrorRef.current?.scrollIntoView({ block: "nearest" });
  }, [error, header]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    void loadReceivingDraft(id)
      .then((draft) => {
        if (cancelled) return;
        const { items, ...rest } = draft;
        setHeader(rest);
        setLines(
          items.map((item) => ({
            ...item,
            receiveQuantity: 0,
            bonusQuantity: 0,
            receivingUnitCost: item.poUnitCost,
            discountPercent: 0,
            saleTax: item.poItemTax ?? 0,
            advTax: 0,
            gst: 0,
            originalPoUnitCost: item.poUnitCost,
            originalSellingPrice: item.currentSellingPrice,
            barcodes: item.barcodes ?? [],
          })),
        );
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(getApiErrorMessage(err, "Failed to load receiving form"));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (loading) return;
    requestAnimationFrame(() => {
      if (pendingReturns.length > 0) {
        firstSettlementRef.current?.focus();
      } else if (lines.length > 0) {
        firstReceiveQtyRef.current?.focus();
      }
    });
  }, [loading, pendingReturns.length, lines.length]);

  useEffect(() => {
    if (!header?.vendorId) {
      setPendingReturns([]);
      return;
    }
    let cancelled = false;
    void loadPendingVendorReturns(header.vendorId)
      .then((rows) => {
        if (!cancelled) setPendingReturns(rows);
      })
      .catch(() => {
        if (!cancelled) setPendingReturns([]);
      });
    return () => {
      cancelled = true;
    };
  }, [header?.vendorId]);

  const subtotal = useMemo(
    () =>
      roundMoney4(
        lines.reduce((sum, line) => sum + lineTaxTotal(line), 0),
      ),
    [lines],
  );
  const totalReceiveQty = useMemo(
    () => lines.reduce((sum, line) => sum + line.receiveQuantity, 0),
    [lines],
  );
  const totalReceivePurchaseQty = useMemo(
    () =>
      lines.reduce(
        (sum, line) =>
          sum + (receivePurchaseQty(line) > 0 ? receivePurchaseQty(line) : 0),
        0,
      ),
    [lines],
  );
  const receiveQtyColumnLabel = useMemo(() => {
    if (lines.length === 0) return "Receive qty";
    const first = lines[0]!;
    const firstUnit = first.orderUnit ?? "box";
    const sameUnit = lines.every(
      (line) => (line.orderUnit ?? "box") === firstUnit,
    );
    if (!sameUnit) return "Receive qty";
    return `Receive qty (${poOrderUnitLabel(firstUnit, first.purchaseUnitName, first.baseUnitName)})`;
  }, [lines]);
  const discountPct = Number(discount) || 0;
  const discountAmount =
    Math.round(((subtotal * discountPct) / 100) * 10000) / 10000;
  const saleTaxN = Number(saleTax) || 0;
  const advTaxN = Number(advTax) || 0;
  const gstN = Number(gst) || 0;
  const incentiveN = Number(incentive) || 0;
  const shelfRentN = Number(shelfRent) || 0;
  const costCharges = useMemo(
    () =>
      goodsReceiptCostCharges({
        saleTax: saleTaxN,
        advTax: advTaxN,
        gst: gstN,
      }),
    [saleTaxN, advTaxN, gstN],
  );
  const costCredits = useMemo(
    () => goodsReceiptCostCredits({ incentive: incentiveN }),
    [incentiveN],
  );
  const returnCredit = useMemo(
    () =>
      roundMoney4(
        pendingReturns.reduce((sum, line) => {
          if (returnSettlements[line.vendorReturnItemId] !== "CASHBACK") {
            return sum;
          }
          return sum + line.lineTotal;
        }, 0),
      ),
    [pendingReturns, returnSettlements],
  );
  const grandTotal = useMemo(
    () =>
      goodsReceiptGrandTotal({
        subtotal,
        discount: discountAmount,
        saleTax: saleTaxN,
        advTax: advTaxN,
        gst: gstN,
        incentive: incentiveN,
        shelfRent: shelfRentN,
        returnCredit,
      }),
    [
      subtotal,
      discountAmount,
      saleTaxN,
      advTaxN,
      gstN,
      incentiveN,
      shelfRentN,
      returnCredit,
    ],
  );
  const paidDisplay = canPayOnReceive ? paidInput : "0";
  const amountPaid = useMemo(() => {
    if (!canPayOnReceive) return 0;
    if (!paidDisplay.trim()) return 0;
    const n = Number(paidDisplay);
    return Number.isFinite(n) ? roundMoney4(n) : Number.NaN;
  }, [canPayOnReceive, paidDisplay]);
  const receiptCredit = useMemo(() => {
    if (!canPayOnReceive) return roundMoney4(grandTotal);
    if (!Number.isFinite(amountPaid)) return 0;
    return roundMoney4(Math.max(0, grandTotal - amountPaid));
  }, [amountPaid, canPayOnReceive, grandTotal]);
  const returnAdjustments = useMemo(
    () => buildReturnAdjustments(pendingReturns, returnSettlements),
    [pendingReturns, returnSettlements],
  );

  useEffect(() => {
    if (!canPayOnReceive || !user?.id) {
      setOwnerCashBalance(0);
      return;
    }
    void window.blackbox?.localDb?.getOwnerCashBalance?.(user.id).then((value) => {
      setOwnerCashBalance(Number.isFinite(value) ? value : 0);
    });
  }, [canPayOnReceive, user?.id, confirmOpen, grandTotal]);

  function updateLine(
    purchaseOrderItemId: string,
    patch: Partial<
      Pick<
        DraftLine,
        | "receiveQuantity"
        | "bonusQuantity"
        | "discountPercent"
        | "saleTax"
        | "advTax"
        | "gst"
      >
    >,
  ) {
    setLines((prev) =>
      prev.map((l) =>
        l.purchaseOrderItemId === purchaseOrderItemId ? { ...l, ...patch } : l,
      ),
    );
  }

  function validateReceive(): boolean {
    if (!id || !header) return false;
    for (const line of lines) {
      if (line.receiveQuantity < 0) {
        setError("Received quantity cannot be negative");
        return false;
      }
      if (receivePurchaseQty(line) > line.orderedQuantity) {
        setError(
          `Received quantity cannot be greater than ordered quantity (${formatPoOrderQuantity(
            {
              quantity: line.orderedQuantity,
              orderUnit: line.orderUnit,
              unitsPerPurchaseUnit: line.unitsPerPurchaseUnit,
              purchaseUnitName: line.purchaseUnitName,
              baseUnitName: line.baseUnitName,
            },
          )}).`,
        );
        return false;
      }
      if (line.bonusQuantity < 0) {
        setError("FOC (pcs) cannot be negative");
        return false;
      }
      if (line.receivingUnitCost < 0) {
        setError("Receiving unit cost cannot be negative");
        return false;
      }
      if (line.discountPercent < 0 || line.discountPercent > 100) {
        setError("Line discount % must be between 0 and 100");
        return false;
      }
      if (line.saleTax < 0 || line.advTax < 0 || line.gst < 0) {
        setError("Line tax amounts cannot be negative");
        return false;
      }
    }
    if (discountPct < 0 || discountPct > 100) {
      setError("Discount % must be between 0 and 100");
      return false;
    }
    if (totalReceiveQty <= 0) {
      setError("You cannot receive with 0 quantity.");
      return false;
    }
    if (canPayOnReceive) {
      if (
        !Number.isFinite(amountPaid) ||
        amountPaid < 0 ||
        amountPaid > grandTotal
      ) {
        setError("Paid amount must be between 0 and the grand total");
        return false;
      }
      if (amountPaid > 0 && expenseExceedsDrawer(amountPaid, ownerCashBalance)) {
        setError(expenseOverDrawerMessage(ownerCashBalance));
        return false;
      }
    }
    return true;
  }

  async function executeConfirm() {
    if (!id || !header) return;

    setSaving(true);
    setError(null);
    try {
      if (canPayOnReceive && amountPaid > 0 && user?.id) {
        const available =
          (await window.blackbox?.localDb?.getOwnerCashBalance?.(user.id)) ?? 0;
        if (expenseExceedsDrawer(amountPaid, available)) {
          setError(expenseOverDrawerMessage(available));
          setSaving(false);
          return;
        }
      }
      if (await isDeviceBound()) {
        const localId = crypto.randomUUID();
        const now = new Date().toISOString();
        const receiptNumber = await allocateReceiptNumber(user?.tenantName ?? "");
        const receipt: GoodsReceiptDetail = {
          id: localId,
          receiptNumber,
          purchaseOrderId: id,
          poNumber: header.poNumber,
          vendorId: header.vendorId,
          vendorName: header.vendorName,
          warehouseId: header.warehouseId,
          warehouseName: header.warehouseName,
          status: "POSTED",
          receivedAt: buildReceivedAtIso(todayIso()),
          voucherNumber: voucherNumber.trim() || null,
          subtotal,
          discount: discountAmount,
          saleTax: saleTaxN,
          advTax: advTaxN,
          gst: gstN,
          incentive: incentiveN,
          shelfRent: shelfRentN,
          tax: saleTaxN,
          otherCharges: 0,
          returnCredit,
          total: grandTotal,
          amountPaid,
          notes: "",
          items: lines.map((l) => ({
            id: crypto.randomUUID(),
            purchaseOrderItemId: l.purchaseOrderItemId,
            productSkuId: l.productSkuId,
            vendorSkuId: l.vendorSkuId,
            productName: l.productName,
            variantName: l.variantName,
            sku: l.sku,
            vendorSkuCode: l.vendorSkuCode,
            purchaseUnitId: l.purchaseUnitId,
            purchaseUnitName: l.purchaseUnitName,
            unitsPerPurchaseUnit: l.unitsPerPurchaseUnit,
            orderedQuantity: l.orderedQuantity,
            receivedQuantity: receivePurchaseQty(l),
            bonusQuantity: l.bonusQuantity,
            poUnitCost: l.poUnitCost,
            receivingUnitCost: l.receivingUnitCost,
            discountPercent: l.discountPercent,
            saleTax: l.saleTax,
            advTax: l.advTax,
            gst: l.gst,
            lineTotal: lineTaxTotal(l),
          })),
          createdAt: now,
          updatedAt: now,
        };
        await commitLocalChange({
          entityType: "goods_receipt",
          entityId: localId,
          operation: "UPSERT",
          payload: {
            ...(receipt as unknown as Record<string, unknown>),
            returnAdjustments,
          },
        });
        if (header.vendorId && grandTotal > 0) {
          const chargeId = crypto.randomUUID();
          await commitLocalChange({
            entityType: "vendor_ledger_entry",
            entityId: chargeId,
            operation: "UPSERT",
            payload: {
              id: chargeId,
              vendorId: header.vendorId,
              entryType: "CHARGE",
              amount: grandTotal,
              goodsReceiptId: localId,
              receiptNumber,
              note: `Receipt ${receiptNumber}`,
              occurredAt: now,
              createdAt: now,
              updatedAt: now,
            },
          });
        }
        if (header.vendorId && amountPaid > 0) {
          const paymentId = crypto.randomUUID();
          await commitLocalChange({
            entityType: "vendor_ledger_entry",
            entityId: paymentId,
            operation: "UPSERT",
            payload: {
              id: paymentId,
              vendorId: header.vendorId,
              entryType: "PAYMENT",
              amount: amountPaid,
              goodsReceiptId: localId,
              receiptNumber,
              note: `Payment on receipt ${receiptNumber}`,
              occurredAt: now,
              createdAt: now,
              updatedAt: now,
            },
          });
          if (canPayOnReceive && user) {
            const expenseId = crypto.randomUUID();
            const payerName = user.fullName?.trim() || user.username;
            await commitLocalChange({
              entityType: "cash_expense",
              entityId: expenseId,
              operation: "UPSERT",
              payload: {
                recordedByUserId: user.id,
                recordedByName: payerName,
                category: "Vendor payment",
                amount: amountPaid,
                note:
                  `Payment on receipt ${receiptNumber}` +
                  (header.vendorName ? ` — ${header.vendorName}` : ""),
                occurredAt: now,
                ownerCash: true,
                createdAt: now,
                updatedAt: now,
              },
            });
          }
        }
        const poPayload = await buildReceivedPurchaseOrderPayload(
          id,
          header,
          lines,
        );
        await commitLocalChange({
          entityType: "purchase_order",
          entityId: id,
          operation: "UPSERT",
          payload: poPayload,
        });
        const totalReceivedQty = totalReceivePurchaseQty;
        const skuIdsWithProductUpsert = new Set<string>();
        for (const line of lines) {
          const unitsPer =
            line.unitsPerPurchaseUnit > 0 ? line.unitsPerPurchaseUnit : 1;
          const purchaseQty = receivePurchaseQty(line);
          const billedDelta = purchaseQty * unitsPer;
          const stockDelta = purchaseQty * unitsPer + line.bonusQuantity;
          if (!(stockDelta > 0)) continue;
          const movementId = crypto.randomUUID();
          if (billedDelta > 0) {
            const lineTaxes = line.saleTax + line.advTax + line.gst;
            const netUnit = landedUnitByQuantity(
              purchaseQty,
              line.receivingUnitCost,
              line.discountPercent,
              totalReceivedQty,
              discountAmount,
              costCharges,
              costCredits,
              lineTaxes,
            );
            const avg = await window.blackbox?.localDb?.applyPurchaseAvgCost(
              line.productSkuId,
              billedDelta,
              netUnit,
              line.unitsPerPurchaseUnit,
            );
            if (avg) {
              await commitLocalChange({
                entityType: "product_sku",
                entityId: line.productSkuId,
                operation: "UPSERT",
                payload: {
                  ...avg.sku,
                  costPrice: avg.avgCost,
                  sellingPrice: line.currentSellingPrice,
                },
              });
              skuIdsWithProductUpsert.add(line.productSkuId);
            }
          }
          await commitLocalChange({
            entityType: "inventory_movement",
            entityId: movementId,
            operation: "EVENT",
            payload: {
              id: movementId,
              productSkuId: line.productSkuId,
              sku: line.sku,
              variantName: line.variantName,
              warehouseId: header.warehouseId,
              warehouseName: header.warehouseName,
              movementType: "PURCHASE_RECEIPT",
              quantity: stockDelta,
              delta: stockDelta,
              referenceType: "goods_receipt",
              referenceId: localId,
              reason: `Receipt ${receipt.receiptNumber}`,
              createdAt: now,
            },
          });
        }
        await persistReceivePriceChangesLocal(header, lines, skuIdsWithProductUpsert);
        await persistReturnSettlementsLocal(
          localId,
          receipt.receiptNumber,
          header.warehouseId,
          header.warehouseName,
          pendingReturns,
          returnSettlements,
          now,
        );
        if (user?.id) {
          await logActivityEvent(
            {
              eventType: "goods_receipt.posted",
              actorUserId: user.id,
              summary: `Received ${receipt.receiptNumber} for Rs ${formatMoney(grandTotal)}`,
              metadata: {
                goodsReceiptId: localId,
                receiptNumber: receipt.receiptNumber,
                purchaseOrderId: id,
                total: grandTotal,
              },
            },
            { actorName: user.fullName?.trim() || user.username },
          );
        }
        void syncNow();
        notify.success("Goods receipt saved.");
        navigate(`/goods-receipts/${receipt.id}`, {
          replace: true,
          state: { receipt },
        });
        return;
      }
      for (const line of lines) {
        if (!line.vendorSkuId || !pricesChanged(line)) continue;
        await purchaseOrdersApi.updateItemPrice(
          id,
          line.purchaseOrderItemId,
          {
            unitCost: line.receivingUnitCost,
            sellingPrice: line.currentSellingPrice,
          },
        );
      }
      const receipt = await goodsReceiptsApi.createReceipt(id, {
        voucherNumber: voucherNumber.trim() || null,
        discount: discountAmount,
        saleTax: saleTaxN,
        advTax: advTaxN,
        gst: gstN,
        incentive: incentiveN,
        shelfRent: shelfRentN,
        amountPaid,
        returnAdjustments:
          returnAdjustments.length > 0 ? returnAdjustments : undefined,
        items: lines.map((l) => ({
          purchaseOrderItemId: l.purchaseOrderItemId,
          receivedQuantity: receivePurchaseQty(l),
          displayReceiveQuantity: l.receiveQuantity,
          bonusQuantity: l.bonusQuantity,
          receivingUnitCost: l.receivingUnitCost,
          discountPercent: l.discountPercent,
          saleTax: l.saleTax,
          advTax: l.advTax,
          gst: l.gst,
        })),
      });

      try {
        await window.blackbox?.localDb?.upsertGoodsReceipt(receipt);
        const po = await purchaseOrdersApi.get(id);
        await window.blackbox?.localDb?.upsertPurchaseOrder(po);
      } catch {
        /* optional cache */
      }

      notify.success("Goods receipt saved.");
      navigate(`/goods-receipts/${receipt.id}`, {
        replace: true,
        state: { receipt },
      });
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to confirm receiving"));
    } finally {
      setSaving(false);
    }
  }

  usePageKeyboard({
    enabled: !loading && Boolean(header),
    onSave: () => {
      if (saving || totalReceiveQty <= 0) return;
      if (!validateReceive()) return;
      setConfirmOpen(true);
    },
  });

  if (loading) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }

  if (!header) {
    return (
      <div
        role="alert"
        className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
      >
        {error ?? "Unable to load receiving form"}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Receive Purchase Order
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Enter received quantities. Confirming posts stock to{" "}
          {header.warehouseName}.
        </p>
      </div>

      <section className={`bb-panel ${FORM_GRID}`}>
        <div className="space-y-1.5">
          <Label>Purchase Order</Label>
          <Input value={header.poNumber} disabled />
        </div>
        <div className="space-y-1.5">
          <Label>Vendor</Label>
          <Input value={header.vendorName} disabled />
        </div>
        <div className="space-y-1.5">
          <Label>Warehouse</Label>
          <Input value={header.warehouseName} disabled />
        </div>
        <div className="space-y-1.5">
          <Label>Receipt date</Label>
          <Input type="date" value={todayIso()} disabled readOnly />
        </div>
        <div className="space-y-1.5">
          <Label>Voucher number</Label>
          <Input
            value={voucherNumber}
            onChange={(e) => setVoucherNumber(e.target.value)}
            placeholder="optional"
          />
        </div>
      </section>

      <FormEnterNav className="space-y-6">
        {pendingReturns.length > 0 ? (
          <section className="bb-panel space-y-3">
            <div>
              <h2 className="text-lg font-medium">Pending returns</h2>
              <p className="text-muted-foreground text-sm">
                Open vendor returns for {header.vendorName}. Choose how to settle
                each line on this receipt.
              </p>
            </div>
            <div className="border-border overflow-x-auto rounded-lg border">
              <table className="bb-table w-full text-left text-sm">
                <thead className="bg-muted/50 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Return</th>
                    <th className="px-3 py-2 font-medium">Product</th>
                    <th className="px-3 py-2 font-medium">Reason</th>
                    <th className="px-3 py-2 font-medium">Qty</th>
                    <th className="px-3 py-2 font-medium">Purchase cost</th>
                    <th className="px-3 py-2 font-medium">Amount</th>
                    <th className="px-3 py-2 font-medium">Settlement</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingReturns.map((line, index) => (
                    <tr key={line.vendorReturnItemId} className="border-border border-t">
                      <td className="px-3 py-2">{line.returnNumber}</td>
                      <td className="px-3 py-2">
                        {line.productName}
                        <div className="text-muted-foreground text-xs">
                          {line.sku}
                          {line.variantName ? ` · ${line.variantName}` : ""}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        {VENDOR_RETURN_REASON_LABELS[line.reason]}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {line.quantity.toLocaleString()} pcs
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {formatMoney(line.unitCost)}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {formatMoney(line.lineTotal)}
                      </td>
                      <td className="px-3 py-2">
                        <select
                          ref={index === 0 ? firstSettlementRef : undefined}
                          className="border-input bg-background h-8 min-w-[8rem] rounded-md border px-2 text-sm"
                          {...formSelectPickerProps()}
                          value={
                            returnSettlements[line.vendorReturnItemId] ?? ""
                          }
                          onChange={(e) => {
                            const value = e.target.value as ReturnSettlementChoice;
                            setReturnSettlements((prev) => ({
                              ...prev,
                              [line.vendorReturnItemId]: value,
                            }));
                          }}
                        >
                          <option value="">Skip</option>
                          <option value="CASHBACK">Cashback</option>
                          <option value="REPLACE">Replace</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        <section className="bb-panel space-y-3">
          <h2 className="text-lg font-medium">Items</h2>
          <div className="border-border overflow-x-auto rounded-lg border">
            <table className="bb-table w-full text-left text-sm">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Product</th>
                  <th className="px-3 py-2 font-medium">SKU</th>
                  <th className="px-3 py-2 font-medium">Ordered</th>
                  <th className="px-3 py-2 font-medium">{receiveQtyColumnLabel}</th>
                  <th className="px-3 py-2 font-medium">FOC (pcs)</th>
                  <th className="px-3 py-2 font-medium">PO price</th>
                  <th className="px-3 py-2 font-medium">Sale price</th>
                  <th className="px-3 py-2 font-medium">Discount %</th>
                  <th className="px-3 py-2 font-medium">S.Tax</th>
                  <th className="px-3 py-2 font-medium">Adv tax</th>
                  <th className="px-3 py-2 font-medium">GST</th>
                  <th className="px-3 py-2 font-medium">Total</th>
                  <th className="px-3 py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                    <tr key={line.purchaseOrderItemId} className="border-border border-t">
                      <td className="px-3 py-2">
                        {line.productName}
                        <div className="text-muted-foreground text-xs">
                          {line.variantName || "—"}
                        </div>
                        <div className="text-muted-foreground text-xs tabular-nums">
                          {formatReceiveBarcodes(line.barcodes)}
                        </div>
                      </td>
                      <td className="px-3 py-2">{line.sku}</td>
                      <td className="px-3 py-2 tabular-nums">
                        {formatPoOrderQuantity({
                          quantity: line.orderedQuantity,
                          orderUnit: line.orderUnit,
                          unitsPerPurchaseUnit: line.unitsPerPurchaseUnit,
                          purchaseUnitName: line.purchaseUnitName,
                          baseUnitName: line.baseUnitName,
                        })}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          ref={index === 0 ? firstReceiveQtyRef : undefined}
                          className="h-8 w-24"
                          value={String(line.receiveQuantity)}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            updateLine(line.purchaseOrderItemId, {
                              receiveQuantity: Number.isNaN(n)
                                ? line.receiveQuantity
                                : n,
                            });
                          }}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          className="h-8 w-24"
                          value={String(line.bonusQuantity)}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            updateLine(line.purchaseOrderItemId, {
                              bonusQuantity: Number.isNaN(n)
                                ? line.bonusQuantity
                                : n,
                            });
                          }}
                        />
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {formatMoney(line.receivingUnitCost)}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {formatMoney(line.currentSellingPrice)}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          className="h-8 w-20"
                          value={String(line.discountPercent)}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            updateLine(line.purchaseOrderItemId, {
                              discountPercent: Number.isNaN(n)
                                ? line.discountPercent
                                : n,
                            });
                          }}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          className="h-8 w-20"
                          value={String(line.saleTax)}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            updateLine(line.purchaseOrderItemId, {
                              saleTax: Number.isNaN(n) ? line.saleTax : n,
                            });
                          }}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          className="h-8 w-20"
                          value={String(line.advTax)}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            updateLine(line.purchaseOrderItemId, {
                              advTax: Number.isNaN(n) ? line.advTax : n,
                            });
                          }}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          className="h-8 w-20"
                          value={String(line.gst)}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            updateLine(line.purchaseOrderItemId, {
                              gst: Number.isNaN(n) ? line.gst : n,
                            });
                          }}
                        />
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {formatMoney(lineTaxTotal(line))}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-col items-start gap-1">
                          {line.vendorSkuId ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setPriceEdit({
                                  productLabel: `${line.productName} · ${line.sku}`,
                                  currentPrice: line.receivingUnitCost,
                                  currentSellingPrice: line.currentSellingPrice,
                                  purchaseOrderItemId: line.purchaseOrderItemId,
                                  purchaseUnitName: line.purchaseUnitName,
                                  unitsPerPurchaseUnit: line.unitsPerPurchaseUnit,
                                  gstPercent: line.gstPercent ?? 0,
                                })
                              }
                            >
                              Update SKU Price
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setBarcodeEdit({
                                productSkuId: line.productSkuId,
                                productLabel: `${line.productName} · ${line.sku}`,
                                purchaseOrderItemId: line.purchaseOrderItemId,
                                purchaseUnitName: line.purchaseUnitName,
                                unitsPerPurchaseUnit: line.unitsPerPurchaseUnit,
                              })
                            }
                          >
                            Add barcode
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      </FormEnterNav>

      <section className="bb-panel grid max-w-sm gap-3 text-sm sm:ml-auto">
        <div className="flex justify-between gap-6">
          <span className="text-muted-foreground">Subtotal</span>
          <span className="tabular-nums">{formatMoney(subtotal)}</span>
        </div>
        <div className="flex items-center justify-between gap-6">
          <Label htmlFor="discount">Discount %</Label>
          <Input
            id="discount"
            className="h-8 w-28"
            value={discount}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDiscount(e.target.value)}
          />
        </div>
        <div className="flex justify-between gap-6">
          <span className="text-muted-foreground">Discount amount</span>
          <span className="tabular-nums">
            {formatMoney(discountAmount)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-6">
          <Label htmlFor="sale-tax">Sale tax</Label>
          <Input
            id="sale-tax"
            className="h-8 w-28"
            value={saleTax}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setSaleTax(e.target.value)}
          />
        </div>
        <div className="flex items-center justify-between gap-6">
          <Label htmlFor="adv-tax">Adv tax</Label>
          <Input
            id="adv-tax"
            className="h-8 w-28"
            value={advTax}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setAdvTax(e.target.value)}
          />
        </div>
        <div className="flex items-center justify-between gap-6">
          <Label htmlFor="gst">GST</Label>
          <Input
            id="gst"
            className="h-8 w-28"
            value={gst}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setGst(e.target.value)}
          />
        </div>
        <div className="flex items-center justify-between gap-6">
          <Label htmlFor="incentive">Incentive</Label>
          <Input
            id="incentive"
            className="h-8 w-28"
            value={incentive}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setIncentive(e.target.value)}
          />
        </div>
        <div className="flex items-center justify-between gap-6">
          <Label htmlFor="shelf-rent">Shelf rent</Label>
          <Input
            id="shelf-rent"
            className="h-8 w-28"
            value={shelfRent}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setShelfRent(e.target.value)}
          />
        </div>
        {returnCredit > 0 ? (
          <div className="flex justify-between gap-6">
            <span className="text-muted-foreground">Return credit</span>
            <span className="tabular-nums text-green-700 dark:text-green-400">
              −{formatMoney(returnCredit)}
            </span>
          </div>
        ) : null}
        <div className="flex justify-between gap-6 border-t pt-2 font-medium">
          <span>Grand total</span>
          <span className="tabular-nums">{formatMoney(grandTotal)}</span>
        </div>
        {canPayOnReceive ? (
          <div className="flex items-center justify-between gap-6">
            <Label htmlFor="amount-paid">Paid</Label>
            <Input
              id="amount-paid"
              className="h-8 w-28"
              inputMode="decimal"
              value={paidDisplay}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                setPaidInput(e.target.value);
              }}
            />
          </div>
        ) : null}
        {canPayOnReceive ? (
          <p className="text-muted-foreground text-sm">
            Cash on hand: Rs {formatMoney(ownerCashBalance)}. Paid cannot exceed
            your cash on hand or the grand total.
          </p>
        ) : (
          <p className="text-muted-foreground text-sm">
            No payment on receive — the full amount is added to vendor credit. An
            owner can record payment on receive or later from Vendor payments.
          </p>
        )}
        {header?.vendorId ? (
          <div className="flex justify-between gap-6">
            <span className="text-muted-foreground">Credit for this vendor</span>
            <span className="tabular-nums">{formatMoney(receiptCredit)}</span>
          </div>
        ) : null}
      </section>

      {error ? (
        <div
          ref={submitErrorRef}
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
        >
          {error}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          disabled={saving || totalReceiveQty <= 0}
          onClick={() => {
            if (!validateReceive()) return;
            setConfirmOpen(true);
          }}
        >
          {saving ? "Confirming…" : "Confirm Receiving"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => navigate(`/purchase-orders/${id}`)}
        >
          Cancel
        </Button>
      </div>

      <KeyboardHints hints={[KEYBOARD_HINT_ENTER, KEYBOARD_HINT_SAVE]} />

      {priceEdit ? (
        <UpdateVendorSkuPriceDialog
          open
          productLabel={priceEdit.productLabel}
          currentPrice={priceEdit.currentPrice}
          currentSellingPrice={priceEdit.currentSellingPrice}
          purchaseUnitName={priceEdit.purchaseUnitName}
          unitsPerPurchaseUnit={priceEdit.unitsPerPurchaseUnit}
          gstPercent={priceEdit.gstPercent}
          onClose={() => setPriceEdit(null)}
          onSaved={(newPrice, newSellingPrice) => {
            setLines((prev) =>
              prev.map((l) =>
                l.purchaseOrderItemId === priceEdit.purchaseOrderItemId
                  ? {
                      ...l,
                      poUnitCost: newPrice,
                      receivingUnitCost: newPrice,
                      currentVendorPurchasePrice: newPrice,
                      currentSellingPrice: newSellingPrice,
                    }
                  : l,
              ),
            );
          }}
        />
      ) : null}

      {barcodeEdit ? (
        <AddSkuBarcodeDialog
          open
          skuId={barcodeEdit.productSkuId}
          productLabel={barcodeEdit.productLabel}
          unitsPerPurchaseUnit={barcodeEdit.unitsPerPurchaseUnit}
          purchaseUnitName={barcodeEdit.purchaseUnitName}
          onClose={() => setBarcodeEdit(null)}
          onAdded={() => {
            const { productSkuId, purchaseOrderItemId } = barcodeEdit;
            void (async () => {
              const rows =
                (await isDeviceBound())
                  ? ((await window.blackbox?.localDb?.listSkuBarcodes?.(
                      productSkuId,
                    )) ?? [])
                  : await skusApi.listBarcodes(productSkuId);
              setLines((prev) =>
                prev.map((l) =>
                  l.purchaseOrderItemId === purchaseOrderItemId
                    ? { ...l, barcodes: rows }
                    : l,
                ),
              );
            })();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm Receiving Voucher?"
        description={
          header ? (
            <>
              <p>PO: {header.poNumber}</p>
              <p>Vendor: {header.vendorName}</p>
              <p>Warehouse: {header.warehouseName}</p>
              <p>Items: {lines.length}</p>
              <p>
                Discount: {discountPct}% ({formatMoney(discountAmount)})
              </p>
              <p>Return credit: {formatMoney(returnCredit)}</p>
              <p>Total: {formatMoney(grandTotal)}</p>
              {canPayOnReceive ? (
                <p>
                  Paid:{" "}
                  {Number.isFinite(amountPaid) ? formatMoney(amountPaid) : "—"}
                </p>
              ) : (
                <p>
                  Vendor credit (full amount): {formatMoney(receiptCredit)}
                </p>
              )}
              {canPayOnReceive ? (
                <p>Vendor credit: {formatMoney(receiptCredit)}</p>
              ) : null}
            </>
          ) : null
        }
        confirmLabel="Confirm Receiving"
        loading={saving}
        onConfirm={async () => {
          await executeConfirm();
          setConfirmOpen(false);
        }}
      />
    </div>
  );
}
