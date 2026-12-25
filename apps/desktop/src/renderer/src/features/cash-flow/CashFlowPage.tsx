import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import {
  businessPeriodBounds,
  CASH_EXPENSE_CATEGORIES,
  expenseExceedsDrawer,
  expenseOverDrawerMessage,
  formatMoney,
  periodDrawerBalances,
  type CashExpenseCategory,
  type CashFlowReport,
  type CashMovementKind,
  type CashMovementRow,
  type DrawerPerson,
  type PendingOwnerPaymentRow,
  type TillCollectionStatus,
} from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { Input } from "@blackbox/ui/input";
import { cashFlowApi } from "@renderer/lib/api/cash-flow";
import { logActivityEvent } from "@renderer/lib/api/activity-logs";
import { ApiError } from "@renderer/lib/api/client";
import { isDeviceBound, commitLocalChange } from "@renderer/lib/local-db/local-write";
import { useSession } from "@renderer/lib/session/context";
import { useSalesAccess } from "@renderer/lib/use-sales-access";
import { useSyncDataVersion } from "@renderer/lib/sync/sync-status";
import { useSupervisorTotp } from "@renderer/components/supervisor-totp-provider";
import { notify, useNotifyError } from "@blackbox/ui/notify";

type Preset = "today" | "week" | "month" | "range";

function isoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function periodFor(
  preset: Preset,
  rangeFrom: string,
  rangeTo: string,
): { from: string; to: string } {
  const now = new Date();
  if (preset === "range") return { from: rangeFrom, to: rangeTo };
  if (preset === "month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { from: isoDate(start), to: isoDate(end) };
  }
  if (preset === "week") {
    const weekday = now.getDay();
    const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
    const monday = new Date(now);
    monday.setDate(now.getDate() + mondayOffset);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return { from: isoDate(monday), to: isoDate(sunday) };
  }
  const today = isoDate(now);
  return { from: today, to: today };
}

function money(value: number): string {
  return `Rs ${formatMoney(value)}`;
}

function when(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function cashMovementEventLabel(
  kind: CashMovementKind,
  status?: TillCollectionStatus,
): string {
  if (kind === "till_collection") {
    const base = "Collect from till";
    if (status === "partial") return `${base} (Partial)`;
    if (status === "full") return `${base} (Full)`;
    return base;
  }
  if (kind === "till_opening") return "Open till";
  if (kind === "till_cash_injection") return "Add cash to till";
  if (kind === "drawer_funding") return "Give cash to manager";
  if (kind === "drawer_submission") return "Submit to owner";
  if (kind === "owner_cash_added") return "Owner added cash";
  return kind;
}

function cashSideLabel(side: "in" | "out" | null): string {
  if (side === "in") return "In";
  if (side === "out") return "Out";
  return "—";
}

type CashMovementSideFilter = "" | "in" | "out" | "none";

function movementPassesFilters(
  row: CashMovementRow,
  filters: {
    managerId: string;
    event: CashMovementKind | "";
    ownerSide: CashMovementSideFilter;
    managerSide: CashMovementSideFilter;
  },
  seeAll: boolean,
): boolean {
  if (filters.managerId && row.managerUserId !== filters.managerId) {
    return false;
  }
  if (filters.event && row.kind !== filters.event) {
    return false;
  }
  if (seeAll && filters.ownerSide) {
    const actual = row.ownerSide ?? "none";
    if (actual !== filters.ownerSide) return false;
  }
  if (filters.managerSide) {
    const actual = row.managerSide ?? "none";
    if (actual !== filters.managerSide) return false;
  }
  return true;
}

export function CashFlowPage() {
  const { user } = useSession();
  const { promptSupervisorTotp } = useSupervisorTotp();
  const { showManagerDashboard, canManageTill } = useSalesAccess();
  const dataVersion = useSyncDataVersion();
  const seeAll = user?.permissions.includes("web.access") ?? false;
  const [preset, setPreset] = useState<Preset>("today");
  const todayIso = isoDate(new Date());
  const [rangeFrom, setRangeFrom] = useState(todayIso);
  const [rangeTo, setRangeTo] = useState(todayIso);
  const [report, setReport] = useState<CashFlowReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [category, setCategory] = useState<CashExpenseCategory>("Rent");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  useNotifyError(formError);
  const [managers, setManagers] = useState<DrawerPerson[]>([]);
  const [rowFundAmounts, setRowFundAmounts] = useState<Record<string, string>>(
    {},
  );
  const [fundingManagerId, setFundingManagerId] = useState<string | null>(null);
  const [floatSaving, setFloatSaving] = useState(false);
  const [floatError, setFloatError] = useState<string | null>(null);
  useNotifyError(floatError);
  const [ownerCashAmount, setOwnerCashAmount] = useState("");
  const [ownerCashAdding, setOwnerCashAdding] = useState(false);
  const [ownerCashError, setOwnerCashError] = useState<string | null>(null);
  useNotifyError(ownerCashError);
  const [submitting, setSubmitting] = useState(false);
  const [submitAmount, setSubmitAmount] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  useNotifyError(submitError);
  const [resolvingSubmissionId, setResolvingSubmissionId] = useState<
    string | null
  >(null);
  const [pendingPaymentError, setPendingPaymentError] = useState<string | null>(
    null,
  );
  useNotifyError(pendingPaymentError);
  const [movementFilterManagerId, setMovementFilterManagerId] = useState("");
  const [movementFilterEvent, setMovementFilterEvent] = useState<
    CashMovementKind | ""
  >("");
  const [movementFilterOwnerSide, setMovementFilterOwnerSide] =
    useState<CashMovementSideFilter>("");
  const [movementFilterManagerSide, setMovementFilterManagerSide] =
    useState<CashMovementSideFilter>("");

  const { from, to } = periodFor(preset, rangeFrom, rangeTo);

  const load = useCallback(async () => {
    if (!user?.id) return;
    setError(null);
    try {
      try {
        businessPeriodBounds(from, to);
      } catch {
        setReport(null);
        setError("End date must be on or after start date.");
        return;
      }
      const bound = await isDeviceBound();
      if (bound && window.blackbox?.localDb?.getCashFlow) {
        setReport(
          await window.blackbox.localDb.getCashFlow({
            userId: user.id,
            managerName: user.fullName || user.username,
            seeAll,
            from,
            to,
          }),
        );
      } else {
        setReport(await cashFlowApi.get(from, to));
      }
    } catch (err: unknown) {
      setReport(null);
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : "Failed to load cash flow");
    } finally {
      setLoading(false);
    }
  }, [user?.id, user?.fullName, user?.username, seeAll, from, to]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  useEffect(() => {
    if (!seeAll) return;
    void cashFlowApi.listManagers().then((rows) => {
      setManagers(rows);
    }).catch(() => {
      setManagers([]);
    });
  }, [seeAll]);

  if (!showManagerDashboard) {
    return <Navigate to="/" replace />;
  }

  async function onRecord(event: FormEvent) {
    event.preventDefault();
    if (!user || !canManageTill) return;
    const parsed = Number(amount);
    if (!(parsed > 0)) {
      setFormError("Enter an amount greater than zero");
      return;
    }
    const owner = user.permissions.includes("web.access");
    const boundForCheck = await isDeviceBound();
    const drawerBalance = owner
      ? (report?.ownerCashBalance ??
        (boundForCheck
          ? ((await window.blackbox?.localDb?.getOwnerCashBalance?.(user.id)) ??
            0)
          : 0))
      : (report?.drawers.find((row) => row.managerUserId === user.id)?.balance ??
        0);
    if (
      (!owner || boundForCheck || report != null) &&
      expenseExceedsDrawer(parsed, drawerBalance)
    ) {
      setFormError(expenseOverDrawerMessage(drawerBalance));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const bound = await isDeviceBound();
      if (bound) {
        const now = new Date().toISOString();
        const id = crypto.randomUUID();
        await commitLocalChange({
          entityType: "cash_expense",
          entityId: id,
          operation: "UPSERT",
          payload: {
            recordedByUserId: user.id,
            recordedByName: user.fullName || user.username,
            category,
            amount: parsed,
            note: note.trim(),
            occurredAt: now,
            ...(user.permissions.includes("web.access")
              ? { ownerCash: true }
              : {}),
            createdAt: now,
            updatedAt: now,
          },
        });
        await logActivityEvent(
          {
            eventType: "cash_expense.recorded",
            actorUserId: user.id,
            summary: `Recorded ${category} of Rs ${formatMoney(parsed)}`,
            metadata: { expenseId: id, category, amount: parsed },
          },
          { actorName: user.fullName?.trim() || user.username },
        );
      } else {
        await cashFlowApi.record({
          category,
          amount: parsed,
          note: note.trim(),
        });
      }
      setAmount("");
      setNote("");
      await load();
      notify.success("Expense recorded.");
    } catch (err: unknown) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not save the expense",
      );
    } finally {
      setSaving(false);
    }
  }

  async function addOwnerCash(amountRaw: string): Promise<void> {
    if (!user || !seeAll) return;
    const parsed = Number(amountRaw);
    if (!(parsed > 0)) {
      setOwnerCashError("Enter an amount greater than zero");
      return;
    }
    setOwnerCashAdding(true);
    setOwnerCashError(null);
    const name = user.fullName?.trim() || user.username;
    try {
      const bound = await isDeviceBound();
      if (bound) {
        const now = new Date().toISOString();
        await commitLocalChange({
          entityType: "owner_cash_entry",
          entityId: crypto.randomUUID(),
          operation: "UPSERT",
          payload: {
            recordedByUserId: user.id,
            recordedByName: name,
            amount: parsed,
            note: "",
            recordedAt: now,
            createdAt: now,
            updatedAt: now,
          },
        });
      } else {
        await cashFlowApi.recordOwnerCash(parsed);
      }
      setOwnerCashAmount("");
      await load();
      notify.success("Cash added.");
    } catch (err: unknown) {
      setOwnerCashError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not add the cash",
      );
    } finally {
      setOwnerCashAdding(false);
    }
  }

  async function fundManagerDrawer(
    managerUserId: string,
    amountRaw: string,
  ): Promise<void> {
    if (!user || !seeAll) return;
    const parsed = Number(amountRaw);
    if (!(parsed > 0)) {
      setFloatError("Enter an amount greater than zero");
      return;
    }
    const manager = managers.find((row) => row.id === managerUserId);
    const drawerRow = report?.drawers.find(
      (row) => row.managerUserId === managerUserId,
    );
    const managerName = manager
      ? manager.fullName.trim() || manager.username
      : (drawerRow?.managerName ?? "Manager");
    const totp = await promptSupervisorTotp({ audience: "owner" });
    if (!totp.approved) return;
    const approverId = totp.supervisorUserId;
    const approverName = totp.supervisorDisplayName?.trim() || "Owner";
    setFloatSaving(true);
    setFundingManagerId(managerUserId);
    setFloatError(null);
    const openerName = user.fullName?.trim() || user.username;
    try {
      const bound = await isDeviceBound();
      if (bound) {
        // Owners may give cash even when their own cash is short; the log notes it.
        const ownerCash =
          (await window.blackbox?.localDb?.getOwnerCashBalance?.(user.id)) ?? 0;
        const now = new Date().toISOString();
        const id = crypto.randomUUID();
        await commitLocalChange({
          entityType: "manager_drawer_opening",
          entityId: id,
          operation: "UPSERT",
          payload: {
            managerUserId,
            managerName,
            amount: parsed,
            openedByUserId: user.id,
            openedByName: openerName,
            approvedByUserId: approverId,
            openedAt: now,
            createdAt: now,
            updatedAt: now,
          },
        });
        const approvalNote =
          (approverId !== user.id ? ` (approved by ${approverName})` : "") +
          (parsed > ownerCash
            ? ` (more than the owner's cash of Rs ${formatMoney(ownerCash)})`
            : "");
        await logActivityEvent(
          {
            eventType: "drawer.opened",
            actorUserId: user.id,
            supervisorUserId: approverId,
            subjectUserId: managerUserId,
            summary: `${openerName} gave Rs ${formatMoney(parsed)} to ${managerName}'s drawer${approvalNote}`,
            metadata: {
              openingId: id,
              managerUserId,
              amount: parsed,
              approvedByUserId: approverId,
              approvedByName: approverName,
            },
          },
          {
            actorName: openerName,
            supervisorName: approverName,
            subjectName: managerName,
          },
        );
      } else {
        await cashFlowApi.recordOpening({
          managerUserId,
          amount: parsed,
          approvalCode: totp.code,
        });
      }
      setRowFundAmounts((prev) => ({ ...prev, [managerUserId]: "" }));
      await load();
      notify.success("Cash given.");
    } catch (err: unknown) {
      setFloatError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not fund the drawer",
      );
    } finally {
      setFloatSaving(false);
      setFundingManagerId(null);
    }
  }

  async function submitCashToOwner(amountRaw: string): Promise<void> {
    if (!user || !canManageTill) return;
    const balance =
      report?.drawers.find((row) => row.managerUserId === user.id)?.balance ?? 0;
    const parsed = Number(amountRaw);
    if (!(parsed > 0)) {
      setSubmitError("Enter an amount greater than zero");
      return;
    }
    if (!(balance > 0) || expenseExceedsDrawer(parsed, balance)) {
      setSubmitError(
        balance > 0
          ? `Submit no more than the drawer balance of Rs ${formatMoney(balance)}`
          : "There is no cash to submit",
      );
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    const managerName = user.fullName?.trim() || user.username;
    try {
      const bound = await isDeviceBound();
      if (bound) {
        const now = new Date().toISOString();
        const id = crypto.randomUUID();
        await commitLocalChange({
          entityType: "manager_drawer_submission",
          entityId: id,
          operation: "UPSERT",
          payload: {
            managerUserId: user.id,
            managerName,
            amount: parsed,
            submittedAt: now,
            status: "pending",
            createdAt: now,
            updatedAt: now,
          },
        });
        await logActivityEvent(
          {
            eventType: "drawer.submitted",
            actorUserId: user.id,
            summary: `${managerName} submitted Rs ${formatMoney(parsed)} cash to the owner (pending approval)`,
            metadata: { submissionId: id, amount: parsed },
          },
          { actorName: managerName },
        );
      } else {
        await cashFlowApi.submit(parsed);
      }
      setSubmitAmount("");
      await load();
      notify.success("Cash submitted.");
    } catch (err: unknown) {
      setSubmitError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not submit the cash",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function resolvePendingPayment(
    row: PendingOwnerPaymentRow,
    status: "accepted" | "rejected",
  ): Promise<void> {
    if (!user || !seeAll) return;
    setResolvingSubmissionId(row.id);
    setPendingPaymentError(null);
    const resolverName = user.fullName?.trim() || user.username;
    try {
      const bound = await isDeviceBound();
      if (bound) {
        const now = new Date().toISOString();
        await commitLocalChange({
          entityType: "manager_drawer_submission",
          entityId: row.id,
          operation: "UPSERT",
          payload: {
            managerUserId: row.managerUserId,
            managerName: row.managerName,
            amount: row.amount,
            submittedAt: row.submittedAt,
            status,
            resolvedAt: now,
            resolvedByUserId: user.id,
            resolvedByName: resolverName,
            updatedAt: now,
          },
        });
      } else if (status === "accepted") {
        await cashFlowApi.acceptSubmission(row.id);
      } else {
        await cashFlowApi.rejectSubmission(row.id);
      }
      await load();
      notify.success(
        status === "accepted" ? "Payment accepted." : "Payment rejected.",
      );
    } catch (err: unknown) {
      setPendingPaymentError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : status === "accepted"
              ? "Could not accept the payment"
              : "Could not reject the payment",
      );
    } finally {
      setResolvingSubmissionId(null);
    }
  }

  const managerCanSubmit = canManageTill && !seeAll;
  const pendingOwnerPayments = report?.pendingOwnerPayments ?? [];

  const ownerDisplayName =
    user?.fullName?.trim() || user?.username || "Owner";
  // Balance = net of the Cash movements and Expenses tables for the selected dates.
  // "Current drawer" is the live running balance that the actions below use.
  const periodBalances = periodDrawerBalances(
    {
      cashMovements: report?.cashMovements ?? [],
      expenses: report?.expenses ?? [],
    },
    {
      seeAll,
      viewerUserId: user?.id ?? "",
      viewerName: ownerDisplayName,
    },
  );
  const balanceDrawers = periodBalances.drawers;
  const balanceOwnerCash = periodBalances.ownerBalance;
  const currentOwnerCash = report?.ownerCashBalance ?? 0;
  const currentDrawerBalance = (managerUserId: string): number =>
    report?.drawers.find((row) => row.managerUserId === managerUserId)
      ?.balance ?? 0;
  const drawerBalanceRows: DrawerBalanceTableRow[] = [];
  if (seeAll && user) {
    drawerBalanceRows.push({
      kind: "owner",
      designation: "Owner",
      name: ownerDisplayName,
      balance: money(balanceOwnerCash),
      current: money(currentOwnerCash),
    });
  }
  for (const drawer of balanceDrawers) {
    drawerBalanceRows.push({
      kind: "manager",
      designation: "Manager",
      name: drawer.managerName,
      balance: money(drawer.balance),
      current: money(currentDrawerBalance(drawer.managerUserId)),
      managerUserId: drawer.managerUserId,
    });
  }
  // Managers with live cash but no activity in the range still show their current drawer.
  for (const live of report?.drawers ?? []) {
    if (balanceDrawers.some((row) => row.managerUserId === live.managerUserId)) {
      continue;
    }
    drawerBalanceRows.push({
      kind: "manager",
      designation: "Manager",
      name: live.managerName,
      balance: money(0),
      current: money(live.balance),
      managerUserId: live.managerUserId,
    });
  }
  // New managers have no cash records yet: still list them so the owner can give cash.
  if (seeAll) {
    for (const manager of managers) {
      if (drawerBalanceRows.some((row) => row.kind === "manager" && row.managerUserId === manager.id)) continue;
      drawerBalanceRows.push({
        kind: "manager",
        designation: "Manager",
        name: manager.fullName.trim() || manager.username,
        balance: money(0),
        current: money(0),
        managerUserId: manager.id,
      });
    }
  }

  const drawerBalanceSubtotal =
    (seeAll ? balanceOwnerCash : 0) +
    balanceDrawers.reduce((sum, drawer) => sum + drawer.balance, 0);
  const drawerCurrentSubtotal =
    (seeAll ? currentOwnerCash : 0) +
    (report?.drawers ?? []).reduce((sum, drawer) => sum + drawer.balance, 0);

  const cashMovementsAll = report?.cashMovements ?? [];
  const filteredCashMovements = useMemo(() => {
    return cashMovementsAll.filter((row) =>
      movementPassesFilters(
        row,
        {
          managerId: movementFilterManagerId,
          event: movementFilterEvent,
          ownerSide: movementFilterOwnerSide,
          managerSide: movementFilterManagerSide,
        },
        seeAll,
      ),
    );
  }, [
    cashMovementsAll,
    movementFilterManagerId,
    movementFilterEvent,
    movementFilterOwnerSide,
    movementFilterManagerSide,
    seeAll,
  ]);

  const movementManagerOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const row of cashMovementsAll) {
      if (!byId.has(row.managerUserId)) {
        byId.set(row.managerUserId, row.managerName);
      }
    }
    return [...byId.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [cashMovementsAll]);

  const cashMovementsEmptyMessage =
    cashMovementsAll.length === 0
      ? "No cash movements in this period."
      : "No cash movements match these filters.";

  const cashMovementSubtotal = filteredCashMovements.reduce(
    (sum, row) => sum + row.amount,
    0,
  );

  function clearMovementFilters(): void {
    setMovementFilterManagerId("");
    setMovementFilterEvent("");
    setMovementFilterOwnerSide("");
    setMovementFilterManagerSide("");
  }

  const cashierSales = report?.cashierCashSales ?? [];
  const cashierSalesTotals = cashierSales.reduce(
    (acc, row) => ({
      cashSales: acc.cashSales + row.cashSales,
      cashRefunds: acc.cashRefunds + row.cashRefunds,
      netCash: acc.netCash + row.netCash,
    }),
    { cashSales: 0, cashRefunds: 0, netCash: 0 },
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Cash flow</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {seeAll
              ? "Owner cash, manager cash, and what moved between them."
              : "Cash you hold: what you received, minus what you gave to tills, spent, or sent to the owner."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["today", "Today"],
              ["week", "This week"],
              ["month", "This month"],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant={preset === id ? "default" : "outline"}
              onClick={() => setPreset(id)}
            >
              {label}
            </Button>
          ))}
          <Input
            type="date"
            className="w-auto"
            aria-label="From date"
            value={rangeFrom}
            onChange={(event) => {
              const value = event.target.value;
              if (!value) return;
              setRangeFrom(value);
              setPreset("range");
            }}
          />
          <Input
            type="date"
            className="w-auto"
            aria-label="To date"
            value={rangeTo}
            onChange={(event) => {
              const value = event.target.value;
              if (!value) return;
              setRangeTo(value);
              setPreset("range");
            }}
          />
        </div>
      </div>

      {error ? (
        <p className="text-destructive text-sm">{error}</p>
      ) : null}

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-medium">Drawer balance</h2>
          <p className="text-muted-foreground text-xs">
            Balance is the net of Cash movements and Expenses for the selected
            dates. Current drawer is the running balance right now.
          </p>
        </div>
        {seeAll ? (
          <p className="text-muted-foreground text-xs">
            Cash collected stays until you spend it on expenses or manager drawers.
          </p>
        ) : null}
        <DrawerBalanceTable
          rows={drawerBalanceRows}
          seeAll={seeAll}
          managerCanSubmit={managerCanSubmit}
          currentUserId={user?.id}
          ownerCashAmount={ownerCashAmount}
          ownerCashAdding={ownerCashAdding}
          onOwnerCashAmountChange={setOwnerCashAmount}
          onAddOwnerCash={() => void addOwnerCash(ownerCashAmount)}
          rowFundAmounts={rowFundAmounts}
          fundingManagerId={fundingManagerId}
          floatSaving={floatSaving}
          onRowFundAmountChange={(managerUserId, value) =>
            setRowFundAmounts((prev) => ({ ...prev, [managerUserId]: value }))
          }
          onFundDrawer={(managerUserId) =>
            void fundManagerDrawer(
              managerUserId,
              rowFundAmounts[managerUserId] ?? "",
            )
          }
          submitAmount={submitAmount}
          submitting={submitting}
          onSubmitAmountChange={setSubmitAmount}
          onSubmitCash={() => void submitCashToOwner(submitAmount)}
          loading={loading}
          empty="No drawer activity yet."
          balanceSubtotal={drawerBalanceSubtotal}
          currentSubtotal={drawerCurrentSubtotal}
        />
        {ownerCashError ? (
          <p className="text-destructive text-sm" role="alert">
            {ownerCashError}
          </p>
        ) : null}
        {floatError ? (
          <p className="text-destructive text-sm" role="alert">
            {floatError}
          </p>
        ) : null}
        {submitError ? (
          <p className="text-destructive text-sm" role="alert">
            {submitError}
          </p>
        ) : null}
        {managerCanSubmit ? (
          <p className="text-muted-foreground text-xs">
            Submitted cash stays in pending until the owner accepts it. Your drawer
            balance reflects amounts awaiting approval.
          </p>
        ) : null}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-medium">Pending payments</h2>
        <p className="text-muted-foreground text-xs">
          Cash managers have handed over that the owner has not accepted yet. All
          time, not limited by the date filter above.
        </p>
        {pendingPaymentError ? (
          <p className="text-destructive text-sm" role="alert">
            {pendingPaymentError}
          </p>
        ) : null}
        {loading && pendingOwnerPayments.length === 0 ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : pendingOwnerPayments.length === 0 ? (
          <p className="text-muted-foreground text-sm">No pending payments.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="bb-table w-full min-w-[32rem] text-sm">
              <thead>
                <tr className="text-muted-foreground border-b text-left text-xs">
                  <th className="px-2 py-2 font-medium">Submitted</th>
                  <th className="px-2 py-2 font-medium">Manager</th>
                  <th className="px-2 py-2 text-right font-medium">Amount</th>
                  <th className="px-2 py-2 font-medium">
                    {seeAll ? "Action" : "Status"}
                  </th>
                </tr>
              </thead>
              <tbody>
                {pendingOwnerPayments.map((row) => (
                  <tr key={row.id} className="border-b">
                    <td className="px-2 py-2">{when(row.submittedAt)}</td>
                    <td className="px-2 py-2">{row.managerName}</td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {money(row.amount)}
                    </td>
                    <td className="px-2 py-2">
                      {seeAll ? (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={resolvingSubmissionId === row.id}
                            onClick={() => void resolvePendingPayment(row, "accepted")}
                          >
                            Accept
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={resolvingSubmissionId === row.id}
                            onClick={() => void resolvePendingPayment(row, "rejected")}
                          >
                            Reject
                          </Button>
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-xs">
                          Awaiting owner
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-medium">Cashier cash sales</h2>
        <p className="text-muted-foreground text-xs">
          Cash on posted sales in this period, minus cash refunds. Card payments are not included.
        </p>
        <MoneyTable
          loading={loading}
          empty="No cash sales in this period."
          columns={["Cashier", "Cash sales", "Cash refunds", "Net cash"]}
          rows={cashierSales.map((row) => [
            row.cashierName,
            money(row.cashSales),
            money(row.cashRefunds),
            money(row.netCash),
          ])}
          footer={
            cashierSales.length > 0
              ? [
                  "Subtotal",
                  money(cashierSalesTotals.cashSales),
                  money(cashierSalesTotals.cashRefunds),
                  money(cashierSalesTotals.netCash),
                ]
              : undefined
          }
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-medium">Cash movements</h2>
        <p className="text-muted-foreground text-xs">
          Till collections, cash the owner gave managers, and cash managers sent to the
          owner in this period.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          {seeAll ? (
            <label className="grid gap-1 text-sm">
              Manager
              <select
                className="border-input bg-background h-9 rounded-md border px-2"
                value={movementFilterManagerId}
                onChange={(event) =>
                  setMovementFilterManagerId(event.target.value)
                }
              >
                <option value="">All</option>
                {movementManagerOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="grid gap-1 text-sm">
            Event
            <select
              className="border-input bg-background h-9 rounded-md border px-2"
              value={movementFilterEvent}
              onChange={(event) =>
                setMovementFilterEvent(
                  event.target.value as CashMovementKind | "",
                )
              }
            >
              <option value="">All</option>
              <option value="till_collection">Collect from till</option>
              <option value="till_opening">Open till</option>
              <option value="till_cash_injection">Add cash</option>
              <option value="drawer_funding">Give cash</option>
              <option value="drawer_submission">Submit to owner</option>
              {seeAll ? (
                <option value="owner_cash_added">Owner added cash</option>
              ) : null}
            </select>
          </label>
          {seeAll ? (
            <label className="grid gap-1 text-sm">
              Owner
              <select
                className="border-input bg-background h-9 rounded-md border px-2"
                value={movementFilterOwnerSide}
                onChange={(event) =>
                  setMovementFilterOwnerSide(
                    event.target.value as CashMovementSideFilter,
                  )
                }
              >
                <option value="">All</option>
                <option value="in">In</option>
                <option value="out">Out</option>
                <option value="none">—</option>
              </select>
            </label>
          ) : null}
          <label className="grid gap-1 text-sm">
            {seeAll ? "Manager" : "Drawer"}
            <select
              className="border-input bg-background h-9 rounded-md border px-2"
              value={movementFilterManagerSide}
              onChange={(event) =>
                setMovementFilterManagerSide(
                  event.target.value as CashMovementSideFilter,
                )
              }
            >
              <option value="">All</option>
              <option value="in">In</option>
              <option value="out">Out</option>
              <option value="none">—</option>
            </select>
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={clearMovementFilters}
          >
            Clear filters
          </Button>
        </div>
        <MoneyTable
          loading={loading}
          empty={cashMovementsEmptyMessage}
          columns={
            seeAll
              ? [
                  "When",
                  "Event",
                  "Manager",
                  "Counterparty",
                  "Owner",
                  "Manager",
                  "Amount",
                ]
              : [
                  "When",
                  "Event",
                  "Manager",
                  "Counterparty",
                  "Drawer",
                  "Amount",
                ]
          }
          rows={filteredCashMovements.map((row) => {
            const base = [
              when(row.at),
              cashMovementEventLabel(row.kind, row.status),
              row.managerName,
              row.counterpartyName,
            ];
            if (seeAll) {
              return [
                ...base,
                cashSideLabel(row.ownerSide),
                cashSideLabel(row.managerSide),
                money(row.amount),
              ];
            }
            return [
              ...base,
              cashSideLabel(row.managerSide),
              money(row.amount),
            ];
          })}
          footer={
            filteredCashMovements.length > 0
              ? seeAll
                ? [
                    "Subtotal",
                    "",
                    "",
                    "",
                    "",
                    "",
                    money(cashMovementSubtotal),
                  ]
                : ["Subtotal", "", "", "", "", money(cashMovementSubtotal)]
              : undefined
          }
        />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Expenses</h2>
        {canManageTill ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => void onRecord(event)}
          >
            <label className="grid gap-1 text-sm">
              Category
              <select
                className="border-input bg-background h-9 rounded-md border px-2"
                value={category}
                onChange={(event) =>
                  setCategory(event.target.value as CashExpenseCategory)
                }
              >
                {CASH_EXPENSE_CATEGORIES.filter(
                  (item) => item !== "Vendor payment",
                ).map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Amount
              <Input
                inputMode="decimal"
                className="w-36"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Note
              <Input
                className="w-56"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Add expense"}
            </Button>
            {formError ? (
              <p className="text-destructive w-full text-sm">{formError}</p>
            ) : (
              <p className="text-muted-foreground w-full text-xs">
                {seeAll
                  ? "This expense is deducted from the owner drawer. Maximum "
                  : "This expense is deducted from your drawer. Maximum "}
                {money(
                  seeAll
                    ? (report?.ownerCashBalance ?? 0)
                    : (report?.drawers.find(
                        (row) => row.managerUserId === user?.id,
                      )?.balance ?? 0),
                )}
                .
              </p>
            )}
          </form>
        ) : null}
        <MoneyTable
          loading={loading}
          empty="No expenses in this period."
          columns={["When", "Recorded by", "Category", "Note", "Amount"]}
          rows={(report?.expenses ?? []).map((row) => [
            when(row.at),
            row.managerName,
            row.category,
            row.note || "—",
            money(row.amount),
          ])}
        />
      </section>
    </div>
  );
}

type DrawerBalanceTableRow =
  | {
      kind: "owner";
      designation: string;
      name: string;
      balance: string;
      current: string;
    }
  | {
      kind: "manager";
      designation: string;
      name: string;
      balance: string;
      current: string;
      managerUserId: string;
    };

function DrawerBalanceTable({
  rows,
  seeAll,
  managerCanSubmit,
  currentUserId,
  ownerCashAmount,
  ownerCashAdding,
  onOwnerCashAmountChange,
  onAddOwnerCash,
  rowFundAmounts,
  fundingManagerId,
  floatSaving,
  onRowFundAmountChange,
  onFundDrawer,
  submitAmount,
  submitting,
  onSubmitAmountChange,
  onSubmitCash,
  empty,
  loading,
  balanceSubtotal,
  currentSubtotal,
}: {
  rows: DrawerBalanceTableRow[];
  seeAll: boolean;
  managerCanSubmit: boolean;
  currentUserId: string | undefined;
  ownerCashAmount: string;
  ownerCashAdding: boolean;
  onOwnerCashAmountChange: (value: string) => void;
  onAddOwnerCash: () => void;
  rowFundAmounts: Record<string, string>;
  fundingManagerId: string | null;
  floatSaving: boolean;
  onRowFundAmountChange: (managerUserId: string, value: string) => void;
  onFundDrawer: (managerUserId: string) => void;
  submitAmount: string;
  submitting: boolean;
  onSubmitAmountChange: (value: string) => void;
  onSubmitCash: () => void;
  empty: string;
  loading: boolean;
  balanceSubtotal: number;
  currentSubtotal: number;
}) {
  const showActionsColumn = seeAll || managerCanSubmit;
  const labeledColumns = [
    "Designation",
    "Name",
    "Closing Balance",
    "Current drawer",
  ] as const;
  if (loading && rows.length === 0) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }
  if (rows.length === 0) {
    return <p className="text-muted-foreground text-sm">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="bb-table w-full text-sm">
        <thead className="bg-muted/40 text-left">
          <tr>
            {labeledColumns.map((column) => (
              <th
                key={column}
                className={`px-3 py-2 font-medium ${column === "Closing Balance" || column === "Current drawer" ? "text-right" : ""}`}
              >
                {column}
              </th>
            ))}
            {showActionsColumn ? (
              <th
                className="px-3 py-2 font-medium"
                aria-label={
                  seeAll ? "Fund or add cash" : "Submit cash to owner"
                }
              />
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.kind === "owner" ? "owner" : row.managerUserId}
              className="border-t"
            >
              <td className="px-3 py-2 font-medium">{row.designation}</td>
              <td className="px-3 py-2">{row.name}</td>
              <td className="px-3 py-2 text-right font-medium tabular-nums">
                {row.balance}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {row.current}
              </td>
              {showActionsColumn ? (
                <td className="px-3 py-2">
                  {seeAll && row.kind === "owner" ? (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Input
                        inputMode="decimal"
                        className="h-8 w-28"
                        placeholder="Amount"
                        aria-label="Cash to add to owner drawer"
                        value={ownerCashAmount}
                        onChange={(event) =>
                          onOwnerCashAmountChange(event.target.value)
                        }
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={ownerCashAdding}
                        onClick={onAddOwnerCash}
                      >
                        {ownerCashAdding ? "Adding…" : "Add cash"}
                      </Button>
                    </div>
                  ) : seeAll && row.kind === "manager" ? (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Input
                        inputMode="decimal"
                        className="h-8 w-28"
                        placeholder="Amount"
                        aria-label={`Opening float for ${row.name}`}
                        value={rowFundAmounts[row.managerUserId] ?? ""}
                        onChange={(event) =>
                          onRowFundAmountChange(
                            row.managerUserId,
                            event.target.value,
                          )
                        }
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={floatSaving}
                        onClick={() => onFundDrawer(row.managerUserId)}
                      >
                        {floatSaving && fundingManagerId === row.managerUserId
                          ? "Saving…"
                          : "Give cash"}
                      </Button>
                    </div>
                  ) : managerCanSubmit &&
                    row.kind === "manager" &&
                    row.managerUserId === currentUserId ? (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Input
                        inputMode="decimal"
                        className="h-8 w-28"
                        placeholder="Amount"
                        aria-label="Amount to submit to owner"
                        value={submitAmount}
                        onChange={(event) =>
                          onSubmitAmountChange(event.target.value)
                        }
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={submitting}
                        onClick={onSubmitCash}
                      >
                        {submitting ? "Submitting…" : "Submit cash to owner"}
                      </Button>
                    </div>
                  ) : null}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t bg-muted/20">
          <tr>
            <td className="px-3 py-2 font-medium">Subtotal</td>
            <td className="px-3 py-2 text-muted-foreground">—</td>
            <td className="px-3 py-2 text-right font-medium tabular-nums">
              {money(balanceSubtotal)}
            </td>
            <td className="px-3 py-2 text-right tabular-nums">
              {money(currentSubtotal)}
            </td>
            {showActionsColumn ? <td className="px-3 py-2" /> : null}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function MoneyTable({
  columns,
  rows,
  empty,
  loading,
  footer,
  footerNumericFromIndex,
}: {
  columns: string[];
  rows: string[][];
  empty: string;
  loading: boolean;
  footer?: string[];
  footerNumericFromIndex?: number;
}) {
  if (loading && rows.length === 0) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }
  if (rows.length === 0) {
    return <p className="text-muted-foreground text-sm">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="bb-table w-full text-sm">
        <thead className="bg-muted/40 text-left">
          <tr>
            {columns.map((column) => (
              <th key={column} className="px-3 py-2 font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t">
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className="px-3 py-2 tabular-nums">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer && footer.length === columns.length ? (
          <tfoot className="border-t bg-muted/20">
            <tr>
              {footer.map((cell, cellIndex) => {
                const isLabel = cellIndex === 0;
                const isNumericRight =
                  footerNumericFromIndex != null &&
                  cellIndex >= footerNumericFromIndex;
                return (
                  <td
                    key={cellIndex}
                    className={`px-3 py-2 font-medium ${
                      isLabel
                        ? "text-left"
                        : isNumericRight
                          ? "text-right tabular-nums"
                          : "tabular-nums"
                    }`}
                  >
                    {cell}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
