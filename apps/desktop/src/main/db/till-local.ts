import type {
  OpenTillRequest,
  ReopenTillRequest,
  TillListItem,
  TillNoteCounts,
  TillSessionDetail,
  TillStatus,
  WithdrawTillRequest,
} from "@blackbox/shared";
import {
  computeTillDenominationTotal,
  DEMO_STORE_TENANT_ID,
  emptyTillNotes,
  formatTillName,
  streamForEntity,
  TILL_CLOSE_REASON_CASHIER_CLOSED,
  tillMaxLimit,
  tillOpeningExceedsDrawer,
  tillOpeningExceedsDrawerMessage,
  tillWithdrawalKind,
  normalizeTillWithdrawalReason,
  validateTillCanClose,
  validateTillInjectionAmount,
  validateTillOpeningBalance,
  validateTillOpeningBalanceAmount,
} from "@blackbox/shared";
import {
  countHeldBillsForCashierLocal,
  openCartHasProductsLocal,
} from "./sales-local";
import { randomUUID } from "node:crypto";
import { getLocalDb } from "./index";
import { getManagerDrawerBalanceLocal } from "./cash-flow-local";
import { readIdentity } from "./identity";
import { enqueueOutbox } from "./outbox-local";
import { getSyncMeta, setSyncMeta } from "./sync-meta";

const ACTIVE_STATUSES: TillStatus[] = [
  "PENDING_APPROVAL",
  "OPEN",
  "CLOSED_LIMIT",
];

type TillRow = {
  id: string;
  tenant_id: string;
  user_id: string;
  user_name: string;
  till_name: string;
  status: TillStatus;
  note_10: number;
  note_20: number;
  note_50: number;
  note_100: number;
  note_500: number;
  note_1000: number;
  note_5000: number;
  opening_total: number;
  opening_balance: number;
  current_cash_balance: number;
  max_cash_limit: number;
  opened_at: string | null;
  closed_at: string | null;
  approved_by_user_id: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  reopened_by_user_id: string | null;
  reopened_by_name: string | null;
  close_reason: string | null;
  funded_by_user_id: string | null;
  created_at: string;
  updated_at: string;
};

function notesFromRow(row: TillRow): TillNoteCounts {
  return {
    note10: row.note_10,
    note20: row.note_20,
    note50: row.note_50,
    note100: row.note_100,
    note500: row.note_500,
    note1000: row.note_1000,
    note5000: row.note_5000,
  };
}

function tillNameFromRow(row: TillRow): string {
  if (row.till_name?.trim()) return row.till_name.trim();
  const name = row.user_name?.trim();
  return name ? `${name} till` : "till";
}

function rowToDetail(row: TillRow): TillSessionDetail {
  return {
    ...notesFromRow(row),
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    tillName: tillNameFromRow(row),
    status: row.status,
    openingTotal: row.opening_total,
    openingBalance: row.opening_balance,
    currentCashBalance: row.current_cash_balance,
    maxCashLimit: row.max_cash_limit,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    approvedByUserId: row.approved_by_user_id,
    approvedByName: row.approved_by_name,
    approvedAt: row.approved_at,
    reopenedByUserId: row.reopened_by_user_id,
    reopenedByName: row.reopened_by_name,
    closeReason: row.close_reason,
    fundedByUserId: row.funded_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToListItem(row: TillRow): TillListItem {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    tillName: tillNameFromRow(row),
    status: row.status,
    openingBalance: row.opening_balance,
    currentCashBalance: row.current_cash_balance,
    maxCashLimit: row.max_cash_limit,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
  };
}

function findActiveSession(userId: string): TillRow | undefined {
  const db = getLocalDb();
  return db
    .prepare(
      `
      select *
      from till_sessions
      where tenant_id = @tenantId
        and user_id = @userId
        and status in ('PENDING_APPROVAL', 'OPEN', 'CLOSED_LIMIT')
      order by opened_at desc, created_at desc
      limit 1
    `,
    )
    .get({ tenantId: DEMO_STORE_TENANT_ID, userId }) as TillRow | undefined;
}

function getSession(id: string): TillRow | undefined {
  const db = getLocalDb();
  return db
    .prepare(
      `select * from till_sessions where tenant_id = @tenantId and id = @id`,
    )
    .get({ tenantId: DEMO_STORE_TENANT_ID, id }) as TillRow | undefined;
}

const TILL_BACKFILL_KEY = "till_sync_backfill_v1";

/** Skip legacy till outbox backfill after tills were loaded from the cloud (full / forced pull). */
export function markTillSyncBackfillComplete(): void {
  if (!readIdentity()) return;
  setSyncMeta(TILL_BACKFILL_KEY, new Date().toISOString());
}

type WithdrawalSyncRow = {
  id: string;
  tillSessionId: string;
  withdrawnByUserId: string;
  withdrawnByName: string;
  note10: number;
  note20: number;
  note50: number;
  note100: number;
  note500: number;
  note1000: number;
  note5000: number;
  withdrawalTotal: number;
  kind: string;
  reason: string | null;
  createdAt: string;
};

type InjectionSyncRow = {
  id: string;
  tillSessionId: string;
  fundedByUserId: string;
  fundedByName: string;
  injectedByUserId: string;
  injectedByName: string;
  amount: number;
  createdAt: string;
};

function publishOutbox(
  entityType: "till_session" | "till_withdrawal" | "till_cash_injection",
  entityId: string,
  payload: Record<string, unknown>,
): void {
  try {
    enqueueOutbox({
      stream: streamForEntity(entityType),
      entityType,
      entityId,
      operation: "UPSERT",
      payload,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Device identity is not bound"
    ) {
      return;
    }
    throw error;
  }
}

function sessionPayload(row: TillRow): Record<string, unknown> {
  return {
    userId: row.user_id,
    userName: row.user_name,
    tillName: tillNameFromRow(row),
    status: row.status,
    note10: row.note_10,
    note20: row.note_20,
    note50: row.note_50,
    note100: row.note_100,
    note500: row.note_500,
    note1000: row.note_1000,
    note5000: row.note_5000,
    openingTotal: row.opening_total,
    openingBalance: row.opening_balance,
    currentCashBalance: row.current_cash_balance,
    maxCashLimit: row.max_cash_limit,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    approvedByUserId: row.approved_by_user_id,
    approvedByName: row.approved_by_name,
    approvedAt: row.approved_at,
    reopenedByUserId: row.reopened_by_user_id,
    reopenedByName: row.reopened_by_name,
    closeReason: row.close_reason,
    fundedByUserId: row.funded_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function publishTillSession(row: TillRow): void {
  publishOutbox("till_session", row.id, sessionPayload(row));
}

function publishSavedSession(id: string): TillSessionDetail {
  const row = getSession(id);
  if (!row) throw new Error("Till session not found");
  publishTillSession(row);
  return rowToDetail(row);
}

function publishWithdrawal(row: WithdrawalSyncRow): void {
  publishOutbox("till_withdrawal", row.id, {
    tillSessionId: row.tillSessionId,
    withdrawnByUserId: row.withdrawnByUserId,
    withdrawnByName: row.withdrawnByName,
    note10: row.note10,
    note20: row.note20,
    note50: row.note50,
    note100: row.note100,
    note500: row.note500,
    note1000: row.note1000,
    note5000: row.note5000,
    withdrawalTotal: row.withdrawalTotal,
    kind: row.kind,
    reason: row.reason ?? null,
    createdAt: row.createdAt,
  });
}

function publishInjection(row: InjectionSyncRow): void {
  publishOutbox("till_cash_injection", row.id, {
    tillSessionId: row.tillSessionId,
    fundedByUserId: row.fundedByUserId,
    fundedByName: row.fundedByName,
    injectedByUserId: row.injectedByUserId,
    injectedByName: row.injectedByName,
    amount: row.amount,
    createdAt: row.createdAt,
  });
}

export function getCurrentTillLocal(userId: string): TillSessionDetail | null {
  const row = findActiveSession(userId);
  return row ? rowToDetail(row) : null;
}

export function getLatestTillSessionLocal(
  userId: string,
): TillSessionDetail | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `
      select *
      from till_sessions
      where tenant_id = @tenantId and user_id = @userId
      order by created_at desc
      limit 1
    `,
    )
    .get({ tenantId: DEMO_STORE_TENANT_ID, userId }) as TillRow | undefined;
  return row ? rowToDetail(row) : null;
}

export function listTillsLocal(query: {
  status?: TillStatus;
  userId?: string;
} = {}): TillListItem[] {
  const db = getLocalDb();
  const where = [
    "tenant_id = @tenantId",
    query.status ? "status = @status" : "",
    query.userId ? "user_id = @userId" : "",
  ]
    .filter(Boolean)
    .join(" and ");

  const rows = db
    .prepare(
      `select * from till_sessions where ${where} order by opened_at desc, created_at desc`,
    )
    .all({
      tenantId: DEMO_STORE_TENANT_ID,
      status: query.status ?? "",
      userId: query.userId ?? "",
    }) as TillRow[];

  return rows.map(rowToListItem);
}

export function openTillLocal(input: {
  userId: string;
  userName: string;
  tillUsername: string;
  body: OpenTillRequest;
  requireApproval: boolean;
  funderUserId?: string;
  funderName?: string;
}): TillSessionDetail {
  const validationError = validateTillOpeningBalanceAmount(
    input.body.openingBalance,
  );
  if (validationError) throw new Error(validationError);
  if (!input.funderUserId) {
    throw new Error("A manager must open this till from their drawer.");
  }
  void input.requireApproval;

  if (findActiveSession(input.userId)) {
    throw new Error("You already have an active till session");
  }

  const db = getLocalDb();
  const latest = db
    .prepare(
      `
      select status from till_sessions
      where tenant_id = @tenantId and user_id = @userId
      order by created_at desc
      limit 1
    `,
    )
    .get({ tenantId: DEMO_STORE_TENANT_ID, userId: input.userId }) as
    | { status: TillStatus }
    | undefined;
  if (latest?.status === "CLOSED") {
    throw new Error("Contact a manager to reopen your till");
  }

  const now = new Date().toISOString();
  const openingBalance = input.body.openingBalance;
  assertManagerCanFundTill(input.funderUserId, input.funderName ?? "", openingBalance);
  const openingTotal = openingBalance;
  const maxLimit = tillMaxLimit(openingBalance);
  const zeroNotes = emptyTillNotes();

  const row: TillRow = {
    id: randomUUID(),
    tenant_id: DEMO_STORE_TENANT_ID,
    user_id: input.userId,
    user_name: input.userName,
    till_name: formatTillName(input.tillUsername),
    status: "OPEN",
    note_10: zeroNotes.note10,
    note_20: zeroNotes.note20,
    note_50: zeroNotes.note50,
    note_100: zeroNotes.note100,
    note_500: zeroNotes.note500,
    note_1000: zeroNotes.note1000,
    note_5000: zeroNotes.note5000,
    opening_total: openingTotal,
    opening_balance: openingBalance,
    current_cash_balance: openingBalance,
    max_cash_limit: maxLimit,
    opened_at: now,
    closed_at: null,
    approved_by_user_id: input.funderUserId,
    approved_by_name: input.funderName ?? "",
    approved_at: now,
    reopened_by_user_id: null,
    reopened_by_name: null,
    close_reason: null,
    funded_by_user_id: input.funderUserId,
    created_at: now,
    updated_at: now,
  };

  db.prepare(
    `
    insert into till_sessions (
      id, tenant_id, user_id, user_name, till_name, status,
      note_10, note_20, note_50, note_100, note_500, note_1000, note_5000,
      opening_total, opening_balance, current_cash_balance, max_cash_limit,
      opened_at, closed_at, approved_by_user_id, approved_by_name, approved_at,
      reopened_by_user_id, reopened_by_name, close_reason, funded_by_user_id,
      created_at, updated_at
    ) values (
      @id, @tenant_id, @user_id, @user_name, @till_name, @status,
      @note_10, @note_20, @note_50, @note_100, @note_500, @note_1000, @note_5000,
      @opening_total, @opening_balance, @current_cash_balance, @max_cash_limit,
      @opened_at, @closed_at, @approved_by_user_id, @approved_by_name, @approved_at,
      @reopened_by_user_id, @reopened_by_name, @close_reason, @funded_by_user_id,
      @created_at, @updated_at
    )
  `,
  ).run(row);

  publishTillSession(row);
  return rowToDetail(row);
}

function assertManagerCanFundTill(
  managerId: string,
  managerName: string,
  openingBalance: number,
): void {
  const available = getManagerDrawerBalanceLocal(managerId, managerName);
  if (tillOpeningExceedsDrawer(openingBalance, available)) {
    throw new Error(tillOpeningExceedsDrawerMessage(available));
  }
}

export function approveTillLocal(input: {
  id: string;
  managerId: string;
  managerName: string;
}): TillSessionDetail {
  const row = getSession(input.id);
  if (!row) throw new Error("Till session not found");
  if (row.status !== "PENDING_APPROVAL") {
    throw new Error("Till session is not pending approval");
  }
  if (!row.funded_by_user_id) {
    assertManagerCanFundTill(
      input.managerId,
      input.managerName,
      row.opening_balance,
    );
  }

  const db = getLocalDb();
  const now = new Date().toISOString();
  db.prepare(
    `
    update till_sessions
    set status = 'OPEN',
        approved_by_user_id = @managerId,
        approved_by_name = @managerName,
        approved_at = @now,
        funded_by_user_id = coalesce(funded_by_user_id, @managerId),
        updated_at = @now
    where id = @id and tenant_id = @tenantId
  `,
  ).run({
    id: input.id,
    tenantId: DEMO_STORE_TENANT_ID,
    managerId: input.managerId,
    managerName: input.managerName,
    now,
  });

  return publishSavedSession(input.id);
}

export function withdrawTillLocal(input: {
  id: string;
  managerId: string;
  managerName: string;
  body: WithdrawTillRequest;
}): TillSessionDetail {
  const row = getSession(input.id);
  if (!row) throw new Error("Till session not found");
  if (row.status !== "CLOSED_LIMIT") {
    throw new Error("Till must be at cash limit before withdrawal");
  }

  const withdrawalTotal = computeTillDenominationTotal(input.body);
  if (withdrawalTotal <= 0) {
    throw new Error("Enter at least one note count to withdraw");
  }
  if (withdrawalTotal > row.current_cash_balance) {
    throw new Error("Withdrawal total exceeds current till cash balance");
  }

  const db = getLocalDb();
  const now = new Date().toISOString();
  const withdrawalId = randomUUID();
  db.prepare(
    `
    insert into till_withdrawals (
      id, tenant_id, till_session_id, withdrawn_by_user_id, withdrawn_by_name,
      note_10, note_20, note_50, note_100, note_500, note_1000, note_5000,
      withdrawal_total, kind, reason, created_at
    ) values (
      @id, @tenantId, @tillSessionId, @withdrawnByUserId, @withdrawnByName,
      @note_10, @note_20, @note_50, @note_100, @note_500, @note_1000, @note_5000,
      @withdrawalTotal, @kind, @reason, @createdAt
    )
  `,
  ).run({
    id: withdrawalId,
    tenantId: DEMO_STORE_TENANT_ID,
    tillSessionId: input.id,
    withdrawnByUserId: input.managerId,
    withdrawnByName: input.managerName,
    note_10: input.body.note10,
    note_20: input.body.note20,
    note_50: input.body.note50,
    note_100: input.body.note100,
    note_500: input.body.note500,
    note_1000: input.body.note1000,
    note_5000: input.body.note5000,
    withdrawalTotal,
    kind: "full",
    reason: normalizeTillWithdrawalReason(input.body.reason),
    createdAt: now,
  });

  db.prepare(
    `
    update till_sessions
    set status = 'CLOSED',
        closed_at = @now,
        close_reason = 'WITHDRAWN',
        updated_at = @now
    where id = @id and tenant_id = @tenantId
  `,
  ).run({ id: input.id, tenantId: DEMO_STORE_TENANT_ID, now });

  const detail = publishSavedSession(input.id);
  publishWithdrawal({
    id: withdrawalId,
    tillSessionId: input.id,
    withdrawnByUserId: input.managerId,
    withdrawnByName: input.managerName,
    note10: input.body.note10,
    note20: input.body.note20,
    note50: input.body.note50,
    note100: input.body.note100,
    note500: input.body.note500,
    note1000: input.body.note1000,
    note5000: input.body.note5000,
    withdrawalTotal,
    kind: "full",
    reason: normalizeTillWithdrawalReason(input.body.reason),
    createdAt: now,
  });
  return detail;
}

export function collectCashLocal(input: {
  id: string;
  managerId: string;
  managerName: string;
  body: WithdrawTillRequest;
}): TillSessionDetail {
  const row = getSession(input.id);
  if (!row) throw new Error("Till session not found");
  if (row.status !== "OPEN" && row.status !== "CLOSED_LIMIT") {
    throw new Error("Till must be open or at cash limit to collect cash");
  }

  const withdrawalTotal = computeTillDenominationTotal(input.body);
  if (withdrawalTotal <= 0) {
    throw new Error("Enter at least one note count to collect");
  }
  if (withdrawalTotal > row.current_cash_balance) {
    throw new Error("Collection total exceeds current till cash balance");
  }

  // Credit the approving supervisor when present, else the logged-in manager.
  const withdrawnByUserId = input.body.supervisorUserId ?? input.managerId;
  const withdrawnByName = input.managerName;

  const db = getLocalDb();
  const now = new Date().toISOString();
  const withdrawalId = randomUUID();
  const kind = tillWithdrawalKind(withdrawalTotal, row.current_cash_balance);
  db.prepare(
    `
    insert into till_withdrawals (
      id, tenant_id, till_session_id, withdrawn_by_user_id, withdrawn_by_name,
      note_10, note_20, note_50, note_100, note_500, note_1000, note_5000,
      withdrawal_total, kind, reason, created_at
    ) values (
      @id, @tenantId, @tillSessionId, @withdrawnByUserId, @withdrawnByName,
      @note_10, @note_20, @note_50, @note_100, @note_500, @note_1000, @note_5000,
      @withdrawalTotal, @kind, @reason, @createdAt
    )
  `,
  ).run({
    id: withdrawalId,
    tenantId: DEMO_STORE_TENANT_ID,
    tillSessionId: input.id,
    withdrawnByUserId,
    withdrawnByName,
    note_10: input.body.note10,
    note_20: input.body.note20,
    note_50: input.body.note50,
    note_100: input.body.note100,
    note_500: input.body.note500,
    note_1000: input.body.note1000,
    note_5000: input.body.note5000,
    withdrawalTotal,
    kind,
    reason: normalizeTillWithdrawalReason(input.body.reason),
    createdAt: now,
  });

  const nextBalance =
    Math.round((row.current_cash_balance - withdrawalTotal) * 10000) / 10000;
  const reopen =
    row.status === "CLOSED_LIMIT" && nextBalance < row.max_cash_limit;

  db.prepare(
    `
    update till_sessions
    set current_cash_balance = @nextBalance,
        status = @status,
        closed_at = @closedAt,
        close_reason = @closeReason,
        updated_at = @now
    where id = @id and tenant_id = @tenantId
  `,
  ).run({
    id: input.id,
    tenantId: DEMO_STORE_TENANT_ID,
    nextBalance,
    status: reopen ? "OPEN" : row.status,
    closedAt: reopen ? null : row.closed_at,
    closeReason: reopen ? null : row.close_reason,
    now,
  });

  const detail = publishSavedSession(input.id);
  publishWithdrawal({
    id: withdrawalId,
    tillSessionId: input.id,
    withdrawnByUserId,
    withdrawnByName,
    note10: input.body.note10,
    note20: input.body.note20,
    note50: input.body.note50,
    note100: input.body.note100,
    note500: input.body.note500,
    note1000: input.body.note1000,
    note5000: input.body.note5000,
    withdrawalTotal,
    kind,
    reason: normalizeTillWithdrawalReason(input.body.reason),
    createdAt: now,
  });
  return detail;
}

export function collectCashByAmountLocal(input: {
  userId: string;
  userName: string;
  amount: number;
  supervisorUserId?: string;
  collectedByName?: string;
  reason?: string | null;
}): TillSessionDetail {
  const row = findActiveSession(input.userId);
  if (!row) throw new Error("No active till session");
  if (row.status !== "OPEN" && row.status !== "CLOSED_LIMIT") {
    throw new Error("Till must be open or at cash limit to collect cash");
  }

  const withdrawalTotal =
    Math.round(input.amount * 10000) / 10000;
  if (withdrawalTotal <= 0) {
    throw new Error("Enter a valid cash received amount");
  }
  if (withdrawalTotal > row.current_cash_balance) {
    throw new Error("Collection amount exceeds current till cash balance");
  }

  const db = getLocalDb();
  const now = new Date().toISOString();
  const withdrawnByUserId = input.supervisorUserId ?? input.userId;
  const withdrawnByName = input.collectedByName?.trim() || "Manager";
  const withdrawalId = randomUUID();
  const kind = tillWithdrawalKind(withdrawalTotal, row.current_cash_balance);
  db.prepare(
    `
    insert into till_withdrawals (
      id, tenant_id, till_session_id, withdrawn_by_user_id, withdrawn_by_name,
      note_10, note_20, note_50, note_100, note_500, note_1000, note_5000,
      withdrawal_total, kind, reason, created_at
    ) values (
      @id, @tenantId, @tillSessionId, @withdrawnByUserId, @withdrawnByName,
      0, 0, 0, 0, 0, 0, 0,
      @withdrawalTotal, @kind, @reason, @createdAt
    )
  `,
  ).run({
    id: withdrawalId,
    tenantId: DEMO_STORE_TENANT_ID,
    tillSessionId: row.id,
    withdrawnByUserId,
    withdrawnByName,
    withdrawalTotal,
    kind,
    reason: normalizeTillWithdrawalReason(input.reason),
    createdAt: now,
  });

  const nextBalance =
    Math.round((row.current_cash_balance - withdrawalTotal) * 10000) / 10000;
  const reopen =
    row.status === "CLOSED_LIMIT" && nextBalance < row.max_cash_limit;

  db.prepare(
    `
    update till_sessions
    set current_cash_balance = @nextBalance,
        status = @status,
        closed_at = @closedAt,
        close_reason = @closeReason,
        updated_at = @now
    where id = @id and tenant_id = @tenantId
  `,
  ).run({
    id: row.id,
    tenantId: DEMO_STORE_TENANT_ID,
    nextBalance,
    status: reopen ? "OPEN" : row.status,
    closedAt: reopen ? null : row.closed_at,
    closeReason: reopen ? null : row.close_reason,
    now,
  });

  const detail = publishSavedSession(row.id);
  publishWithdrawal({
    id: withdrawalId,
    tillSessionId: row.id,
    withdrawnByUserId,
    withdrawnByName,
    note10: 0,
    note20: 0,
    note50: 0,
    note100: 0,
    note500: 0,
    note1000: 0,
    note5000: 0,
    withdrawalTotal,
    kind,
    reason: normalizeTillWithdrawalReason(input.reason),
    createdAt: now,
  });
  return detail;
}

export function injectCashLocal(input: {
  id: string;
  managerId: string;
  managerName: string;
  fundedByUserId: string;
  fundedByName: string;
  amount: number;
}): TillSessionDetail {
  const row = getSession(input.id);
  if (!row) throw new Error("Till session not found");
  if (row.status !== "OPEN" && row.status !== "CLOSED_LIMIT") {
    throw new Error("Till must be open or at cash limit to inject cash");
  }

  const amount = Math.round(input.amount * 10000) / 10000;
  const validationError = validateTillInjectionAmount(amount);
  if (validationError) throw new Error(validationError);

  assertManagerCanFundTill(input.fundedByUserId, input.fundedByName, amount);

  const db = getLocalDb();
  const now = new Date().toISOString();
  const injectionId = randomUUID();
  const nextBalance =
    Math.round((row.current_cash_balance + amount) * 10000) / 10000;

  db.prepare(
    `
    insert into till_cash_injections (
      id, tenant_id, till_session_id,
      funded_by_user_id, funded_by_name,
      injected_by_user_id, injected_by_name,
      amount, created_at
    ) values (
      @id, @tenantId, @tillSessionId,
      @fundedByUserId, @fundedByName,
      @injectedByUserId, @injectedByName,
      @amount, @createdAt
    )
  `,
  ).run({
    id: injectionId,
    tenantId: DEMO_STORE_TENANT_ID,
    tillSessionId: row.id,
    fundedByUserId: input.fundedByUserId,
    fundedByName: input.fundedByName,
    injectedByUserId: input.managerId,
    injectedByName: input.managerName,
    amount,
    createdAt: now,
  });

  db.prepare(
    `
    update till_sessions
    set current_cash_balance = @nextBalance,
        updated_at = @now
    where id = @id and tenant_id = @tenantId
  `,
  ).run({
    id: row.id,
    tenantId: DEMO_STORE_TENANT_ID,
    nextBalance,
    now,
  });

  const detail = publishSavedSession(row.id);
  publishInjection({
    id: injectionId,
    tillSessionId: row.id,
    fundedByUserId: input.fundedByUserId,
    fundedByName: input.fundedByName,
    injectedByUserId: input.managerId,
    injectedByName: input.managerName,
    amount,
    createdAt: now,
  });
  return detail;
}

export function closeTillLocal(input: {
  userId: string;
  userName: string;
}): TillSessionDetail {
  const row = findActiveSession(input.userId);
  if (!row) throw new Error("No active till session");
  if (row.status !== "OPEN") {
    throw new Error("Till must be open to close");
  }

  const heldBillsCount = countHeldBillsForCashierLocal(input.userId);
  const openCartHasProducts = openCartHasProductsLocal(input.userId);
  const closeError = validateTillCanClose({
    currentCashBalance: row.current_cash_balance,
    heldBillsCount,
    openCartHasProducts,
  });
  if (closeError) {
    throw new Error(closeError);
  }

  const db = getLocalDb();
  const now = new Date().toISOString();

  db.prepare(
    `
      update till_sessions
      set status = 'CLOSED',
          closed_at = @closedAt,
          close_reason = @closeReason,
          updated_at = @now
      where id = @id and tenant_id = @tenantId
    `,
  ).run({
    id: row.id,
    tenantId: DEMO_STORE_TENANT_ID,
    closedAt: now,
    closeReason: TILL_CLOSE_REASON_CASHIER_CLOSED,
    now,
  });

  return publishSavedSession(row.id);
}

export function reopenTillLocal(input: {
  id: string;
  managerId: string;
  managerName: string;
  body: ReopenTillRequest;
}): TillSessionDetail {
  const previous = getSession(input.id);
  if (!previous) throw new Error("Till session not found");
  if (previous.status !== "CLOSED") {
    throw new Error("Till must be closed before reopening");
  }

  const notesTotal = computeTillDenominationTotal(input.body);
  const amountOnly = notesTotal <= 0;
  const validationError = amountOnly
    ? validateTillOpeningBalanceAmount(input.body.openingBalance)
    : validateTillOpeningBalance(input.body, input.body.openingBalance);
  if (validationError) throw new Error(validationError);

  if (findActiveSession(previous.user_id)) {
    throw new Error("Cashier already has an active till session");
  }

  const db = getLocalDb();
  const now = new Date().toISOString();
  const openingBalance = input.body.openingBalance;
  assertManagerCanFundTill(input.managerId, input.managerName, openingBalance);
  const openingTotal = amountOnly ? openingBalance : notesTotal;
  const maxLimit = tillMaxLimit(openingBalance);
  const zeroNotes = amountOnly ? emptyTillNotes() : null;
  const supervisorId = input.body.supervisorUserId ?? input.managerId;

  const row: TillRow = {
    id: randomUUID(),
    tenant_id: DEMO_STORE_TENANT_ID,
    user_id: previous.user_id,
    user_name: previous.user_name,
    till_name: previous.till_name || tillNameFromRow(previous),
    status: "OPEN",
    note_10: zeroNotes?.note10 ?? input.body.note10,
    note_20: zeroNotes?.note20 ?? input.body.note20,
    note_50: zeroNotes?.note50 ?? input.body.note50,
    note_100: zeroNotes?.note100 ?? input.body.note100,
    note_500: zeroNotes?.note500 ?? input.body.note500,
    note_1000: zeroNotes?.note1000 ?? input.body.note1000,
    note_5000: zeroNotes?.note5000 ?? input.body.note5000,
    opening_total: openingTotal,
    opening_balance: openingBalance,
    current_cash_balance: openingBalance,
    max_cash_limit: maxLimit,
    opened_at: now,
    closed_at: null,
    approved_by_user_id: supervisorId,
    approved_by_name: input.managerName,
    approved_at: now,
    reopened_by_user_id: supervisorId,
    reopened_by_name: input.managerName,
    close_reason: null,
    funded_by_user_id: input.managerId,
    created_at: now,
    updated_at: now,
  };

  db.prepare(
    `
    insert into till_sessions (
      id, tenant_id, user_id, user_name, till_name, status,
      note_10, note_20, note_50, note_100, note_500, note_1000, note_5000,
      opening_total, opening_balance, current_cash_balance, max_cash_limit,
      opened_at, closed_at, approved_by_user_id, approved_by_name, approved_at,
      reopened_by_user_id, reopened_by_name, close_reason, funded_by_user_id,
      created_at, updated_at
    ) values (
      @id, @tenant_id, @user_id, @user_name, @till_name, @status,
      @note_10, @note_20, @note_50, @note_100, @note_500, @note_1000, @note_5000,
      @opening_total, @opening_balance, @current_cash_balance, @max_cash_limit,
      @opened_at, @closed_at, @approved_by_user_id, @approved_by_name, @approved_at,
      @reopened_by_user_id, @reopened_by_name, @close_reason, @funded_by_user_id,
      @created_at, @updated_at
    )
  `,
  ).run(row);

  publishTillSession(row);
  return rowToDetail(row);
}

export function upsertTillSessionLocal(detail: TillSessionDetail): void {
  const db = getLocalDb();
  const now = new Date().toISOString();
  db.prepare(
    `
    insert into till_sessions (
      id, tenant_id, user_id, user_name, till_name, status,
      note_10, note_20, note_50, note_100, note_500, note_1000, note_5000,
      opening_total, opening_balance, current_cash_balance, max_cash_limit,
      opened_at, closed_at, approved_by_user_id, approved_by_name, approved_at,
      reopened_by_user_id, reopened_by_name, close_reason, funded_by_user_id,
      created_at, updated_at
    ) values (
      @id, @tenant_id, @user_id, @user_name, @till_name, @status,
      @note_10, @note_20, @note_50, @note_100, @note_500, @note_1000, @note_5000,
      @opening_total, @opening_balance, @current_cash_balance, @max_cash_limit,
      @opened_at, @closed_at, @approved_by_user_id, @approved_by_name, @approved_at,
      @reopened_by_user_id, @reopened_by_name, @close_reason, @funded_by_user_id,
      @created_at, @updated_at
    )
    on conflict(id) do update set
      user_name = excluded.user_name,
      till_name = excluded.till_name,
      status = excluded.status,
      note_10 = excluded.note_10,
      note_20 = excluded.note_20,
      note_50 = excluded.note_50,
      note_100 = excluded.note_100,
      note_500 = excluded.note_500,
      note_1000 = excluded.note_1000,
      note_5000 = excluded.note_5000,
      opening_total = excluded.opening_total,
      opening_balance = excluded.opening_balance,
      current_cash_balance = excluded.current_cash_balance,
      max_cash_limit = excluded.max_cash_limit,
      opened_at = excluded.opened_at,
      closed_at = excluded.closed_at,
      approved_by_user_id = excluded.approved_by_user_id,
      approved_by_name = excluded.approved_by_name,
      approved_at = excluded.approved_at,
      reopened_by_user_id = excluded.reopened_by_user_id,
      reopened_by_name = excluded.reopened_by_name,
      close_reason = excluded.close_reason,
      funded_by_user_id = excluded.funded_by_user_id,
      updated_at = excluded.updated_at
  `,
  ).run({
    id: detail.id,
    tenant_id: DEMO_STORE_TENANT_ID,
    user_id: detail.userId,
    user_name: detail.userName,
    till_name: detail.tillName,
    status: detail.status,
    note_10: detail.note10,
    note_20: detail.note20,
    note_50: detail.note50,
    note_100: detail.note100,
    note_500: detail.note500,
    note_1000: detail.note1000,
    note_5000: detail.note5000,
    opening_total: detail.openingTotal,
    opening_balance: detail.openingBalance,
    current_cash_balance: detail.currentCashBalance,
    max_cash_limit: detail.maxCashLimit,
    opened_at: detail.openedAt,
    closed_at: detail.closedAt,
    approved_by_user_id: detail.approvedByUserId,
    approved_by_name: detail.approvedByName,
    approved_at: detail.approvedAt,
    reopened_by_user_id: detail.reopenedByUserId,
    reopened_by_name: detail.reopenedByName,
    close_reason: detail.closeReason,
    funded_by_user_id: detail.fundedByUserId ?? null,
    created_at: detail.createdAt ?? now,
    updated_at: detail.updatedAt ?? now,
  });
}

export function applyTillCashFromSaleLocal(input: {
  userId: string;
  cashPaymentTotal: number;
  skipForManager?: boolean;
}): void {
  if (input.skipForManager || input.cashPaymentTotal <= 0) return;

  const row = findActiveSession(input.userId);
  if (!row || row.status !== "OPEN") return;

  const db = getLocalDb();
  const nextBalance =
    Math.round((row.current_cash_balance + input.cashPaymentTotal) * 10000) /
    10000;
  const now = new Date().toISOString();

  if (nextBalance >= row.max_cash_limit) {
    db.prepare(
      `
      update till_sessions
      set current_cash_balance = @nextBalance,
          status = 'CLOSED_LIMIT',
          closed_at = @now,
          close_reason = 'LIMIT_REACHED',
          updated_at = @now
      where id = @id
    `,
    ).run({ id: row.id, nextBalance, now });
    publishSavedSession(row.id);
    return;
  }

  db.prepare(
    `
    update till_sessions
    set current_cash_balance = @nextBalance, updated_at = @now
    where id = @id
  `,
  ).run({ id: row.id, nextBalance, now });
  publishSavedSession(row.id);
}

export function assertTillCanPostSaleLocal(input: {
  userId: string;
  skipForManager?: boolean;
  cashPaymentTotal: number;
}): void {
  if (input.skipForManager) return;

  const row = findActiveSession(input.userId);
  if (!row || row.status !== "OPEN") {
    if (row?.status === "PENDING_APPROVAL") {
      throw new Error("Till is pending manager approval");
    }
    if (row?.status === "CLOSED_LIMIT") {
      throw new Error(
        "Till cash limit reached. Contact a manager to withdraw and reopen.",
      );
    }
    throw new Error("Open your till before posting sales");
  }

  if (input.cashPaymentTotal <= 0) return;
}

export function applyTillCashRefundLocal(input: {
  userId: string;
  refundAmount: number;
  skipForManager?: boolean;
}): void {
  if (input.skipForManager || input.refundAmount <= 0) return;

  const row = findActiveSession(input.userId);
  if (!row || row.status !== "OPEN") {
    throw new Error("Open your till before paying refunds");
  }

  if (input.refundAmount > row.current_cash_balance) {
    throw new Error("Till does not have enough cash for this refund");
  }

  const db = getLocalDb();
  const nextBalance =
    Math.round((row.current_cash_balance - input.refundAmount) * 10000) /
    10000;
  const now = new Date().toISOString();

  db.prepare(
    `
    update till_sessions
    set current_cash_balance = @nextBalance, updated_at = @now
    where id = @id
  `,
  ).run({ id: row.id, nextBalance, now });
  publishSavedSession(row.id);
}

export function applyTillReturnCreditOnSaleLocal(input: {
  userId: string;
  cashPaymentTotal: number;
  cashBackFromCredit: number;
  skipForManager?: boolean;
}): void {
  if (input.skipForManager) return;

  const row = findActiveSession(input.userId);
  if (!row || row.status !== "OPEN") {
    throw new Error("Open your till before posting sales");
  }

  const netChange =
    Math.round((input.cashPaymentTotal - input.cashBackFromCredit) * 10000) /
    10000;

  if (input.cashBackFromCredit > row.current_cash_balance) {
    throw new Error("Till does not have enough cash for return credit payout");
  }

  const nextBalance =
    Math.round((row.current_cash_balance + netChange) * 10000) / 10000;
  const db = getLocalDb();
  const now = new Date().toISOString();

  if (nextBalance >= row.max_cash_limit) {
    db.prepare(
      `
      update till_sessions
      set current_cash_balance = @nextBalance,
          status = 'CLOSED_LIMIT',
          closed_at = @now,
          close_reason = 'LIMIT_REACHED',
          updated_at = @now
      where id = @id
    `,
    ).run({ id: row.id, nextBalance, now });
    publishSavedSession(row.id);
    return;
  }

  db.prepare(
    `
    update till_sessions
    set current_cash_balance = @nextBalance, updated_at = @now
    where id = @id
  `,
  ).run({ id: row.id, nextBalance, now });
  publishSavedSession(row.id);
}

export function assertTillCanPayRefundLocal(input: {
  userId: string;
  refundAmount: number;
  skipForManager?: boolean;
}): void {
  if (input.skipForManager || input.refundAmount <= 0) return;

  const row = findActiveSession(input.userId);
  if (!row || row.status !== "OPEN") {
    throw new Error("Open your till before paying refunds");
  }
  if (input.refundAmount > row.current_cash_balance) {
    throw new Error("Till does not have enough cash for this refund");
  }
}

export function applyTillCashInjectionFromSync(row: InjectionSyncRow): void {
  const db = getLocalDb();
  const existed = db
    .prepare(
      `select id from till_cash_injections where id = @id and tenant_id = @tenantId`,
    )
    .get({ id: row.id, tenantId: DEMO_STORE_TENANT_ID });
  upsertTillCashInjectionLocal(row);
  if (!existed) {
    const session = getSession(row.tillSessionId);
    if (session) {
      const now = new Date().toISOString();
      const nextBalance =
        Math.round((session.current_cash_balance + row.amount) * 10000) / 10000;
      db.prepare(
        `
        update till_sessions
        set current_cash_balance = @nextBalance, updated_at = @now
        where id = @id and tenant_id = @tenantId
      `,
      ).run({
        id: row.tillSessionId,
        tenantId: DEMO_STORE_TENANT_ID,
        nextBalance,
        now,
      });
    }
  }
}

export function upsertTillCashInjectionLocal(row: InjectionSyncRow): void {
  getLocalDb()
    .prepare(
      `
      insert into till_cash_injections (
        id, tenant_id, till_session_id,
        funded_by_user_id, funded_by_name,
        injected_by_user_id, injected_by_name,
        amount, created_at
      ) values (
        @id, @tenantId, @tillSessionId,
        @fundedByUserId, @fundedByName,
        @injectedByUserId, @injectedByName,
        @amount, @createdAt
      )
      on conflict(id) do update set
        till_session_id = excluded.till_session_id,
        funded_by_user_id = excluded.funded_by_user_id,
        funded_by_name = excluded.funded_by_name,
        injected_by_user_id = excluded.injected_by_user_id,
        injected_by_name = excluded.injected_by_name,
        amount = excluded.amount
    `,
    )
    .run({
      id: row.id,
      tenantId: DEMO_STORE_TENANT_ID,
      tillSessionId: row.tillSessionId,
      fundedByUserId: row.fundedByUserId,
      fundedByName: row.fundedByName,
      injectedByUserId: row.injectedByUserId,
      injectedByName: row.injectedByName,
      amount: row.amount,
      createdAt: row.createdAt,
    });
}

export function upsertTillWithdrawalLocal(row: WithdrawalSyncRow): void {
  getLocalDb()
    .prepare(
      `
      insert into till_withdrawals (
        id, tenant_id, till_session_id, withdrawn_by_user_id, withdrawn_by_name,
        note_10, note_20, note_50, note_100, note_500, note_1000, note_5000,
        withdrawal_total, kind, reason, created_at
      ) values (
        @id, @tenantId, @tillSessionId, @withdrawnByUserId, @withdrawnByName,
        @note10, @note20, @note50, @note100, @note500, @note1000, @note5000,
        @withdrawalTotal, @kind, @reason, @createdAt
      )
      on conflict(id) do update set
        till_session_id = excluded.till_session_id,
        withdrawn_by_user_id = excluded.withdrawn_by_user_id,
        withdrawn_by_name = excluded.withdrawn_by_name,
        note_10 = excluded.note_10,
        note_20 = excluded.note_20,
        note_50 = excluded.note_50,
        note_100 = excluded.note_100,
        note_500 = excluded.note_500,
        note_1000 = excluded.note_1000,
        note_5000 = excluded.note_5000,
        withdrawal_total = excluded.withdrawal_total,
        kind = excluded.kind,
        reason = excluded.reason
    `,
    )
    .run({
      id: row.id,
      tenantId: DEMO_STORE_TENANT_ID,
      tillSessionId: row.tillSessionId,
      withdrawnByUserId: row.withdrawnByUserId,
      withdrawnByName: row.withdrawnByName,
      note10: row.note10,
      note20: row.note20,
      note50: row.note50,
      note100: row.note100,
      note500: row.note500,
      note1000: row.note1000,
      note5000: row.note5000,
      withdrawalTotal: row.withdrawalTotal,
      kind: row.kind || "full",
      reason: normalizeTillWithdrawalReason(row.reason),
      createdAt: row.createdAt,
    });
}

export function enqueueExistingTillsOnce(): void {
  if (!readIdentity()) return;
  if (getSyncMeta(TILL_BACKFILL_KEY)) return;

  const db = getLocalDb();
  const pending = new Set(
    (
      db
        .prepare(
          `select entity_type || ':' || entity_id as key
           from local_sync_outbox
           where status in ('pending', 'pushing')
             and entity_type in ('till_session', 'till_withdrawal', 'till_cash_injection')`,
        )
        .all() as { key: string }[]
    ).map((row) => row.key),
  );

  const sessions = db
    .prepare(`select * from till_sessions where tenant_id = ?`)
    .all(DEMO_STORE_TENANT_ID) as TillRow[];
  for (const row of sessions) {
    if (pending.has(`till_session:${row.id}`)) continue;
    publishTillSession(row);
  }

  const withdrawals = db
    .prepare(
      `select id,
              till_session_id as tillSessionId,
              withdrawn_by_user_id as withdrawnByUserId,
              withdrawn_by_name as withdrawnByName,
              note_10 as note10,
              note_20 as note20,
              note_50 as note50,
              note_100 as note100,
              note_500 as note500,
              note_1000 as note1000,
              note_5000 as note5000,
              withdrawal_total as withdrawalTotal,
              kind,
              reason,
              created_at as createdAt
       from till_withdrawals
       where tenant_id = ?`,
    )
    .all(DEMO_STORE_TENANT_ID) as WithdrawalSyncRow[];
  for (const row of withdrawals) {
    if (pending.has(`till_withdrawal:${row.id}`)) continue;
    publishWithdrawal(row);
  }

  setSyncMeta(TILL_BACKFILL_KEY, new Date().toISOString());
}
