import {
  expenseExceedsDrawer,
  expenseOverDrawerMessage,
  formatMoney,
  roundMoney4,
  type AuthUser,
  type VendorPaymentMethod,
} from "@blackbox/shared";
import { vendorsApi } from "@renderer/lib/api/vendors";
import { logActivityEvent } from "@renderer/lib/api/activity-logs";
import { commitLocalChange, isDeviceBound } from "@renderer/lib/local-db/local-write";
import { loadVendorLedger } from "@renderer/lib/local-db/entity-source";

export type RecordVendorPaymentInput = {
  vendorId: string;
  vendorName: string;
  amount: number;
  method: VendorPaymentMethod;
  reference?: string;
  note?: string;
  vendorCredit: number;
  user: AuthUser;
};

export type RecordVendorPaymentResult = {
  occurredAt: string;
  creditRemaining?: number;
  amount: number;
  note: string;
  vendorName: string;
};

export async function recordVendorPaymentDesktop(
  input: RecordVendorPaymentInput,
): Promise<RecordVendorPaymentResult> {
  const {
    vendorId,
    vendorName,
    method,
    vendorCredit,
    user,
  } = input;
  const amount = roundMoney4(input.amount);
  if (!(amount > 0)) {
    throw new Error("Payment amount must be greater than zero");
  }
  if (amount > vendorCredit) {
    throw new Error(`Payment cannot exceed vendor credit (${vendorCredit})`);
  }
  const reference = input.reference?.trim() ?? "";
  if (method === "BANK" && !reference) {
    throw new Error("Enter the transaction id");
  }
  const note = input.note?.trim() ?? "";
  const occurredAt = new Date().toISOString();
  const creditBefore = vendorCredit;
  const owner = user.permissions.includes("web.access");

  if (await isDeviceBound()) {
    if (method === "CASH") {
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
        throw new Error(expenseOverDrawerMessage(available));
      }
    }
    const entryId = crypto.randomUUID();
    await commitLocalChange({
      entityType: "vendor_ledger_entry",
      entityId: entryId,
      operation: "UPSERT",
      payload: {
        id: entryId,
        vendorId,
        entryType: "PAYMENT",
        amount,
        goodsReceiptId: null,
        receiptNumber: null,
        paymentMethod: method,
        referenceNumber: method === "BANK" ? reference : null,
        note,
        occurredAt,
        createdAt: occurredAt,
        updatedAt: occurredAt,
      },
    });
    const expenseId = method === "CASH" ? crypto.randomUUID() : null;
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
          note: note || `Vendor payment to ${vendorName}`,
          occurredAt,
          ...(owner ? { ownerCash: true } : {}),
          createdAt: occurredAt,
          updatedAt: occurredAt,
        },
      });
    }
    const methodLabel = method === "BANK" ? "bank transfer" : "cash";
    const referenceLabel = method === "BANK" ? ` (ref ${reference})` : "";
    await logActivityEvent(
      {
        eventType: "vendor.paid",
        actorUserId: user.id,
        summary: `${user.fullName?.trim() || user.username} paid Rs ${formatMoney(amount)} by ${methodLabel} to ${vendorName}${referenceLabel}`,
        metadata: {
          vendorId,
          entryId,
          expenseId,
          amount,
          method,
          referenceNumber: method === "BANK" ? reference : null,
        },
      },
      { actorName: user.fullName?.trim() || user.username },
    );
  } else {
    await vendorsApi.recordPayment(vendorId, {
      amount,
      method,
      referenceNumber: method === "BANK" ? reference : undefined,
      note: note || undefined,
    });
  }

  let creditRemaining = roundMoney4(Math.max(0, creditBefore - amount));
  try {
    const next = await loadVendorLedger(vendorId);
    creditRemaining = next.credit;
  } catch {
    /* receipt can use computed remainder */
  }

  return {
    occurredAt,
    creditRemaining,
    amount,
    note,
    vendorName,
  };
}