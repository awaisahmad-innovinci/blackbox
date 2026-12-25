import type { SaleDetail } from "@blackbox/shared";
import {
  loadSale,
  loadSaleReturnCreditForSale,
  loadSales,
} from "@renderer/lib/local-db/entity-source";

export type LastSaleSummary = {
  saleId: string;
  saleNumber: string;
  billAmount: number;
  cashPaid: number;
  cashBack: number;
};

const STORAGE_PREFIX = "blackbox.lastSaleSummary.";

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`;
}

export function lastSaleSummaryFromDetail(
  detail: SaleDetail,
  returnCreditAmount = 0,
): LastSaleSummary {
  const credit = round4(Math.max(0, returnCreditAmount));
  const amountDue = round4(Math.max(0, detail.total - credit));
  const cashPayment = detail.payments.find((row) => row.method === "CASH");
  const cashPaid =
    detail.cashTendered != null
      ? round4(detail.cashTendered)
      : cashPayment
        ? round4(cashPayment.amount)
        : 0;
  const cashChange =
    detail.cashTendered != null
      ? round4(Math.max(0, detail.cashTendered - amountDue))
      : 0;
  const cashBackFromCredit = round4(Math.max(0, credit - detail.total));
  return {
    saleId: detail.id,
    saleNumber: detail.saleNumber,
    billAmount: round4(detail.total),
    cashPaid,
    cashBack: round4(cashChange + cashBackFromCredit),
  };
}

export function readLastSaleSummary(userId: string): LastSaleSummary | null {
  try {
    const raw = sessionStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastSaleSummary>;
    if (
      typeof parsed.saleId !== "string" ||
      typeof parsed.saleNumber !== "string" ||
      typeof parsed.billAmount !== "number" ||
      typeof parsed.cashPaid !== "number" ||
      typeof parsed.cashBack !== "number"
    ) {
      return null;
    }
    return {
      saleId: parsed.saleId,
      saleNumber: parsed.saleNumber,
      billAmount: parsed.billAmount,
      cashPaid: parsed.cashPaid,
      cashBack: parsed.cashBack,
    };
  } catch {
    return null;
  }
}

export function writeLastSaleSummary(
  userId: string,
  summary: LastSaleSummary,
): void {
  try {
    sessionStorage.setItem(storageKey(userId), JSON.stringify(summary));
  } catch {
    /* ignore quota / private mode */
  }
}

export async function loadLastSaleSummaryFromSale(
  saleId: string,
): Promise<LastSaleSummary | null> {
  try {
    const [detail, credit] = await Promise.all([
      loadSale(saleId),
      loadSaleReturnCreditForSale(saleId),
    ]);
    if (detail.status !== "POSTED") return null;
    return lastSaleSummaryFromDetail(detail, credit?.amount ?? 0);
  } catch {
    return null;
  }
}

export async function loadLatestLastSaleSummary(
  userId: string,
): Promise<LastSaleSummary | null> {
  try {
    const page = await loadSales({
      status: "POSTED",
      postedBy: userId,
      page: 1,
      pageSize: 1,
    });
    const latest = page.items[0];
    if (!latest) return null;
    const [detail, credit] = await Promise.all([
      loadSale(latest.id),
      loadSaleReturnCreditForSale(latest.id),
    ]);
    if (detail.status !== "POSTED") return null;
    if (detail.postedBy && detail.postedBy !== userId) return null;
    return lastSaleSummaryFromDetail(detail, credit?.amount ?? 0);
  } catch {
    return null;
  }
}
