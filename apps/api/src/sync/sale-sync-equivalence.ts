import { asFbrInvoiceStatus, roundMoney4 } from "@blackbox/shared";
import type { EntityManager } from "typeorm";
import { Sale, SaleLine, SalePayment } from "../db/entities";

function num(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function moneyEq(a: unknown, b: unknown): boolean {
  return roundMoney4(num(a)) === roundMoney4(num(b));
}

function strEq(a: unknown, b: unknown): boolean {
  return String(a ?? "").trim() === String(b ?? "").trim();
}

function dateEq(existing: Date | null, incoming: unknown): boolean {
  if (!existing && (incoming == null || incoming === "")) return true;
  if (!existing || incoming == null || incoming === "") return false;
  const a = existing.getTime();
  const b = new Date(String(incoming)).getTime();
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
}

type NormLine = {
  productSkuId: string;
  quantity: number;
  focQuantity: number;
  unitPrice: number;
  lineTotal: number;
  discountPercent: number;
  gstPercent: number;
  sellUnit: string;
};

function normPushLine(item: Record<string, unknown>): NormLine {
  const qty = num(item.quantity);
  const focQty = Math.max(0, Math.floor(num(item.focQuantity)));
  const unitPrice = num(item.unitPrice);
  return {
    productSkuId: String(item.productSkuId ?? ""),
    quantity: roundMoney4(qty),
    focQuantity: roundMoney4(focQty),
    unitPrice: roundMoney4(unitPrice),
    lineTotal: roundMoney4(num(item.lineTotal ?? qty * unitPrice)),
    discountPercent: roundMoney4(num(item.discountPercent)),
    gstPercent: roundMoney4(num(item.gstPercent)),
    sellUnit: String(item.sellUnit ?? "pc"),
  };
}

function normDbLine(line: SaleLine): NormLine {
  return {
    productSkuId: String(line.productSkuId),
    quantity: roundMoney4(num(line.quantity)),
    focQuantity: roundMoney4(num(line.focQuantity)),
    unitPrice: roundMoney4(num(line.unitPrice)),
    lineTotal: roundMoney4(num(line.lineTotal)),
    discountPercent: roundMoney4(num(line.discountPercent)),
    gstPercent: roundMoney4(num(line.gstPercent)),
    sellUnit: String(line.sellUnit ?? "pc"),
  };
}

function sortLines(lines: NormLine[]): NormLine[] {
  return [...lines].sort((a, b) => {
    const bySku = a.productSkuId.localeCompare(b.productSkuId);
    if (bySku !== 0) return bySku;
    if (a.quantity !== b.quantity) return a.quantity - b.quantity;
    return a.unitPrice - b.unitPrice;
  });
}

function linesEqual(a: NormLine[], b: NormLine[]): boolean {
  const left = sortLines(a);
  const right = sortLines(b);
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const l = left[i]!;
    const r = right[i]!;
    if (
      l.productSkuId !== r.productSkuId ||
      l.quantity !== r.quantity ||
      l.focQuantity !== r.focQuantity ||
      l.unitPrice !== r.unitPrice ||
      l.lineTotal !== r.lineTotal ||
      l.discountPercent !== r.discountPercent ||
      l.gstPercent !== r.gstPercent ||
      l.sellUnit !== r.sellUnit
    ) {
      return false;
    }
  }
  return true;
}

type NormPayment = { method: string; amount: number; reference: string };

function normPaymentsFromPush(items: Array<Record<string, unknown>>): NormPayment[] {
  return items
    .map((p) => ({
      method: String(p.method ?? "CASH"),
      amount: roundMoney4(num(p.amount)),
      reference: String(p.reference ?? "").trim(),
    }))
    .sort((a, b) =>
      a.method.localeCompare(b.method) || a.amount - b.amount || a.reference.localeCompare(b.reference),
    );
}

function normPaymentsFromDb(rows: SalePayment[]): NormPayment[] {
  return rows
    .map((p) => ({
      method: String(p.method),
      amount: roundMoney4(num(p.amount)),
      reference: String(p.reference ?? "").trim(),
    }))
    .sort((a, b) =>
      a.method.localeCompare(b.method) || a.amount - b.amount || a.reference.localeCompare(b.reference),
    );
}

function paymentsEqual(a: NormPayment[], b: NormPayment[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.method !== b[i]!.method || a[i]!.amount !== b[i]!.amount) return false;
    if (a[i]!.reference !== b[i]!.reference) return false;
  }
  return true;
}

export function saleFbrWouldChange(
  row: Pick<
    Sale,
  | "fbrInvoiceNumber"
  | "fbrStatus"
  | "fbrError"
  | "fbrSubmittedAt"
  | "fbrSellerNtn"
  >,
  p: Record<string, unknown>,
): boolean {
  const incomingFbrInvoice =
    p.fbrInvoiceNumber != null && String(p.fbrInvoiceNumber).trim() !== ""
      ? String(p.fbrInvoiceNumber).trim()
      : null;
  const incomingFbrStatus = String(p.fbrStatus ?? "");
  const serverTerminal =
    row.fbrStatus === "submitted" ||
    row.fbrStatus === "failed" ||
    row.fbrStatus === "excluded";
  const incomingDowngradesServer =
    !incomingFbrInvoice &&
    serverTerminal &&
    (incomingFbrStatus === "" ||
      incomingFbrStatus === "pending" ||
      (incomingFbrStatus === "excluded" &&
        (row.fbrStatus === "submitted" || row.fbrStatus === "failed")));
  const keepServerFbr =
    (Boolean(row.fbrInvoiceNumber) && !incomingFbrInvoice) ||
    incomingDowngradesServer;
  if (keepServerFbr) return false;

  if (incomingFbrInvoice && incomingFbrInvoice !== (row.fbrInvoiceNumber ?? null)) {
    return true;
  }
  const incomingStatus = asFbrInvoiceStatus(p.fbrStatus);
  if (incomingStatus && incomingStatus !== row.fbrStatus) return true;

  if (p.fbrError !== undefined) {
    const errorText = p.fbrError == null ? "" : String(p.fbrError).trim();
    const nextError = errorText || null;
    if (nextError !== (row.fbrError ?? null)) return true;
  }
  if (p.fbrSubmittedAt) {
    const next = new Date(String(p.fbrSubmittedAt)).getTime();
    const cur = row.fbrSubmittedAt?.getTime() ?? null;
    if (cur !== next) return true;
  }
  const incomingNtn =
    p.fbrSellerNtn != null && String(p.fbrSellerNtn).trim() !== ""
      ? String(p.fbrSellerNtn).trim()
      : null;
  if (incomingNtn && incomingNtn !== (row.fbrSellerNtn ?? null)) return true;
  return false;
}

export async function saleBusinessPayloadEquivalent(
  manager: EntityManager,
  tenantId: string,
  saleId: string,
  row: Sale,
  p: Record<string, unknown>,
): Promise<boolean> {
  if (!strEq(p.status ?? "POSTED", row.status)) return false;
  if (!strEq(p.warehouseId, row.warehouseId)) return false;
  if (!strEq(p.saleNumber, row.saleNumber)) return false;
  if (!moneyEq(p.subtotal, row.subtotal)) return false;
  if (!moneyEq(p.gstRate, row.gstRate)) return false;
  if (!moneyEq(p.gstAmount, row.gstAmount)) return false;
  if (!moneyEq(p.salesTaxRate, row.salesTaxRate)) return false;
  if (!moneyEq(p.salesTaxAmount, row.salesTaxAmount)) return false;
  if (!moneyEq(p.total, row.total)) return false;
  if (!strEq(p.customerName ?? "CASH SALES CUSTOMER", row.customerName)) return false;
  if (!strEq(p.notes ?? "", row.notes)) return false;
  if (!strEq(p.postedBy ?? "", row.postedBy ?? "")) return false;
  if (!strEq(p.deviceId ?? "", row.deviceId ?? "")) return false;
  if (!dateEq(row.postedAt, p.postedAt)) return false;

  const cashIncoming =
    p.cashTendered != null && p.cashTendered !== ""
      ? String(p.cashTendered)
      : null;
  const cashRow = row.cashTendered != null ? String(row.cashTendered) : null;
  if (cashIncoming !== cashRow) {
    if (!(cashIncoming == null && cashRow == null) && !moneyEq(cashIncoming, cashRow)) {
      return false;
    }
  }

  const pushItems = Array.isArray(p.items)
    ? (p.items as Array<Record<string, unknown>>)
    : [];
  const pushPayments = Array.isArray(p.payments)
    ? (p.payments as Array<Record<string, unknown>>)
    : [];

  const dbLines = await manager.find(SaleLine, {
    where: { saleId, tenantId },
  });
  const dbPayments = await manager.find(SalePayment, {
    where: { saleId, tenantId },
  });

  if (!linesEqual(pushItems.map(normPushLine), dbLines.map(normDbLine))) {
    return false;
  }
  if (!paymentsEqual(normPaymentsFromPush(pushPayments), normPaymentsFromDb(dbPayments))) {
    return false;
  }
  return true;
}

export type SalePushReplayMode = "full" | "noop" | "fbr_only";

export type SalePushClassifyResult =
  | { mode: SalePushReplayMode }
  | { mode: "conflict"; reason: string };

export async function classifySalePush(
  manager: EntityManager,
  tenantId: string,
  entityId: string,
  p: Record<string, unknown>,
): Promise<SalePushClassifyResult> {
  const incomingStatus = String(p.status ?? "POSTED");
  const existing = await manager.findOne(Sale, {
    where: { id: entityId, tenantId },
  });
  if (!existing) {
    return { mode: "full" };
  }

  if (existing.status === "VOID") {
    if (incomingStatus === "VOID") return { mode: "noop" };
    return { mode: "conflict", reason: "posted sale content mismatch" };
  }

  if (existing.status === "POSTED") {
    if (incomingStatus === "VOID") return { mode: "full" };
    if (incomingStatus !== "POSTED") {
      return { mode: "conflict", reason: "posted sale content mismatch" };
    }
    const businessEq = await saleBusinessPayloadEquivalent(
      manager,
      tenantId,
      entityId,
      existing,
      p,
    );
    if (!businessEq) {
      return { mode: "conflict", reason: "posted sale content mismatch" };
    }
    if (saleFbrWouldChange(existing, p)) {
      return { mode: "fbr_only" };
    }
    return { mode: "noop" };
  }

  return { mode: "full" };
}