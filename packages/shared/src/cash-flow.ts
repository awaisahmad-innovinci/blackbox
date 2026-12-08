import { formatMoney, roundMoney4 } from "./inventory";

/** Store calendar is Pakistan (UTC+5, no daylight saving). */
const BUSINESS_OFFSET = "+05:00";

export const CASH_EXPENSE_CATEGORIES = [
  "Rent",
  "Electricity",
  "Internet",
  "Other",
  "Bank deposit",
  "Vendor payment",
] as const;

export type CashExpenseCategory = (typeof CASH_EXPENSE_CATEGORIES)[number];

export function isCashExpenseCategory(
  value: string,
): value is CashExpenseCategory {
  return (CASH_EXPENSE_CATEGORIES as readonly string[]).includes(value);
}

/** True when a new or updated expense would take the drawer below zero. */
export function expenseExceedsDrawer(amount: number, available: number): boolean {
  return roundMoney4(amount) > roundMoney4(available);
}

export function expenseOverDrawerMessage(available: number): string {
  const shown = roundMoney4(Math.max(0, available));
  return `Expense cannot be more than the drawer balance of Rs ${formatMoney(shown)}`;
}

/** Cash collection from a cashier till: full when no cash remains in the till. */
export function tillWithdrawalKind(
  withdrawalTotal: number,
  balanceBefore: number,
): "full" | "partial" {
  const next = roundMoney4(balanceBefore - withdrawalTotal);
  return next <= 0 ? "full" : "partial";
}

export interface CashierCashSaleRow {
  cashierUserId: string;
  cashierName: string;
  cashSales: number;
  cashRefunds: number;
  netCash: number;
}

export type TillCollectionStatus = "full" | "partial";

export interface CashCollectionRow {
  id: string;
  at: string;
  managerUserId: string;
  managerName: string;
  cashierUserId: string;
  cashierName: string;
  status: TillCollectionStatus;
  amount: number;
}

export type DrawerSubmissionStatus = "pending" | "accepted" | "rejected";

/** Submissions that reduce manager drawer balance. */
export const DRAWER_SUBMISSION_MANAGER_STATUSES: DrawerSubmissionStatus[] = [
  "pending",
  "accepted",
];

/** Submissions credited to owner drawer. */
export const DRAWER_SUBMISSION_OWNER_CREDIT_STATUS: DrawerSubmissionStatus =
  "accepted";

export interface PendingOwnerPaymentRow {
  id: string;
  submittedAt: string;
  managerUserId: string;
  managerName: string;
  amount: number;
  status: "pending";
}

export type CashMovementKind =
  | "till_collection"
  | "till_opening"
  | "till_cash_injection"
  | "drawer_funding"
  | "drawer_submission"
  | "owner_cash_added";

export interface CashMovementRow {
  id: string;
  at: string;
  kind: CashMovementKind;
  managerUserId: string;
  managerName: string;
  /** Cashier for till events; "Owner" for drawer funding/submission */
  counterpartyName: string;
  ownerSide: "in" | "out" | null;
  managerSide: "in" | "out" | null;
  amount: number;
  /** Only for till_collection */
  status?: TillCollectionStatus;
}

export interface CashExpenseRow {
  id: string;
  at: string;
  managerUserId: string;
  managerName: string;
  category: CashExpenseCategory;
  amount: number;
  note: string;
}

export interface ManagerDrawerBalance {
  managerUserId: string;
  managerName: string;
  openingFloat: number;
  collected: number;
  expenses: number;
  tillFloats: number;
  submitted: number;
  balance: number;
}

export type DrawerPerson = {
  id: string;
  fullName: string;
  username: string;
};

export interface RecordManagerDrawerOpeningRequest {
  managerUserId: string;
  amount: number;
  /** Owner TOTP at time of fund (required for online API). */
  approvalCode: string;
}

export function managerDrawerBalance(parts: {
  openingFloat: number;
  collected: number;
  expenses: number;
  tillFloats: number;
  submitted: number;
}): number {
  return roundMoney4(
    parts.openingFloat +
      parts.collected -
      parts.expenses -
      parts.tillFloats -
      parts.submitted,
  );
}

export function tillOpeningExceedsDrawer(
  opening: number,
  available: number,
): boolean {
  return roundMoney4(opening) > roundMoney4(available);
}

export function tillOpeningExceedsDrawerMessage(available: number): string {
  const shown = formatMoney(Math.max(0, roundMoney4(available)));
  return `Amount exceeds the manager drawer balance of Rs ${shown}`;
}

export interface CashFlowReport {
  periodFrom: string;
  periodTo: string;
  cashierCashSales: CashierCashSaleRow[];
  collections: CashCollectionRow[];
  cashMovements: CashMovementRow[];
  expenses: CashExpenseRow[];
  drawers: ManagerDrawerBalance[];
  /** Open manager→owner submissions awaiting owner action. Not limited to report dates. */
  pendingOwnerPayments: PendingOwnerPaymentRow[];
  /** Running owner drawer. Zero unless the viewer is the owner. Not limited to the report dates. */
  ownerCashBalance: number;
}

/**
 * Net drawer balances for the report's date range, derived from the same rows
 * the Cash movements and Expenses tables show (no carry-over from before the
 * range). Pending submissions are not in the movements list, so they are not
 * counted here.
 */
export function periodDrawerBalances(
  report: Pick<CashFlowReport, "cashMovements" | "expenses">,
  options: { seeAll: boolean; viewerUserId: string; viewerName: string },
): { drawers: ManagerDrawerBalance[]; ownerBalance: number } {
  const { seeAll, viewerUserId, viewerName } = options;
  const parts = new Map<
    string,
    {
      name: string;
      openingFloat: number;
      collected: number;
      expenses: number;
      tillFloats: number;
      submitted: number;
    }
  >();
  const touch = (id: string, name: string) => {
    const current = parts.get(id) ?? {
      name: name.trim() || "Manager",
      openingFloat: 0,
      collected: 0,
      expenses: 0,
      tillFloats: 0,
      submitted: 0,
    };
    if (current.name === "Manager" && name.trim()) current.name = name.trim();
    parts.set(id, current);
    return current;
  };

  let ownerIn = 0;
  let ownerOut = 0;
  for (const row of report.cashMovements) {
    if (row.ownerSide === "in") ownerIn += row.amount;
    if (row.ownerSide === "out") ownerOut += row.amount;
    if (row.kind === "owner_cash_added") continue;
    const manager = touch(row.managerUserId, row.managerName);
    if (row.kind === "till_collection") manager.collected += row.amount;
    else if (row.kind === "drawer_funding") manager.openingFloat += row.amount;
    else if (row.kind === "drawer_submission") manager.submitted += row.amount;
    else if (row.kind === "till_opening" || row.kind === "till_cash_injection") {
      manager.tillFloats += row.amount;
    }
  }

  let ownerExpenses = 0;
  for (const row of report.expenses) {
    if (seeAll && row.managerUserId === viewerUserId) {
      ownerExpenses += row.amount;
      continue;
    }
    touch(row.managerUserId, row.managerName).expenses += row.amount;
  }

  if (!seeAll && viewerUserId && !parts.has(viewerUserId)) {
    touch(viewerUserId, viewerName);
  }

  const drawers = [...parts.entries()]
    .map(([managerUserId, row]) => ({
      managerUserId,
      managerName: row.name,
      openingFloat: roundMoney4(row.openingFloat),
      collected: roundMoney4(row.collected),
      expenses: roundMoney4(row.expenses),
      tillFloats: roundMoney4(row.tillFloats),
      submitted: roundMoney4(row.submitted),
      balance: managerDrawerBalance(row),
    }))
    .sort((a, b) => a.managerName.localeCompare(b.managerName));

  return {
    drawers,
    ownerBalance: seeAll ? roundMoney4(ownerIn - ownerOut - ownerExpenses) : 0,
  };
}

export interface RecordCashExpenseRequest {
  category: CashExpenseCategory;
  amount: number;
  note?: string;
}

export interface BusinessPeriodBounds {
  from: string;
  to: string;
  startIso: string;
  endIso: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Inclusive calendar days in the store timezone, as a half-open instant range. */
export function businessPeriodBounds(
  from: string,
  to: string,
): BusinessPeriodBounds {
  if (!DAY.test(from) || !DAY.test(to) || from > to) {
    throw new Error("Invalid date range");
  }
  const start = new Date(`${from}T00:00:00${BUSINESS_OFFSET}`);
  const endDay = new Date(`${to}T00:00:00${BUSINESS_OFFSET}`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(endDay.getTime())) {
    throw new Error("Invalid date range");
  }
  const end = new Date(endDay.getTime() + 24 * 60 * 60 * 1000);
  return {
    from,
    to,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}
