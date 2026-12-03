import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import {
  businessPeriodBounds,
  expenseExceedsDrawer,
  expenseOverDrawerMessage,
  formatMoney,
  isCashExpenseCategory,
  managerDrawerBalance,
  roundMoney4,
  type CashCollectionRow,
  type CashExpenseCategory,
  type CashExpenseRow,
  type CashFlowReport,
  type CashMovementRow,
  type CashierCashSaleRow,
  type DrawerPerson,
  type CashSubmissionToday,
  type ManagerDrawerBalance,
  type PendingOwnerPaymentRow,
  type RecordCashExpenseRequest,
  type RecordManagerDrawerOpeningRequest,
} from "@blackbox/shared";
import { randomUUID } from "node:crypto";
import { DataSource, Repository } from "typeorm";
import type { TenantContext } from "../common/tenant-context";
import {
  CashExpense,
  ManagerDrawerOpening,
  ManagerDrawerSubmission,
  OwnerCashEntry,
  User,
} from "../db/entities";
import { ActivityLogService } from "../activity-log/activity-log.service";
import { TotpService } from "../auth/totp/totp.service";

function num(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function roundMoney(value: number): number {
  return roundMoney4(Number.isFinite(value) ? value : 0);
}

@Injectable()
export class CashFlowService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(CashExpense)
    private readonly expenses: Repository<CashExpense>,
    @InjectRepository(ManagerDrawerOpening)
    private readonly openings: Repository<ManagerDrawerOpening>,
    @InjectRepository(ManagerDrawerSubmission)
    private readonly submissions: Repository<ManagerDrawerSubmission>,
    @InjectRepository(OwnerCashEntry)
    private readonly ownerCashEntries: Repository<OwnerCashEntry>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly activityLog: ActivityLogService,
    private readonly totp: TotpService,
  ) {}

  seesEveryDrawer(permissions: readonly string[]): boolean {
    return permissions.includes("web.access");
  }

  async ownerCashBalance(
    tenantId: string,
    ownerUserId: string,
    exclude?: { expenseId?: string; openingId?: string },
  ): Promise<number> {
    const rows = await this.dataSource.query<{ balance: string }[]>(
      `select
         coalesce((
             select sum(amount) from manager_drawer_submissions
             where tenant_id = $1 and status = 'accepted'
           ), 0)
         + coalesce((select sum(amount) from owner_cash_entries where tenant_id = $1), 0)
         - coalesce((
             select sum(amount) from cash_expenses
             where tenant_id = $1
               and recorded_by_user_id = $2
               and ($3::uuid is null or id <> $3::uuid)
           ), 0)
         - coalesce((
             select sum(amount) from manager_drawer_openings
             where tenant_id = $1
               and ($4::uuid is null or id <> $4::uuid)
           ), 0) as balance`,
      [
        tenantId,
        ownerUserId,
        exclude?.expenseId ?? null,
        exclude?.openingId ?? null,
      ],
    );
    return roundMoney(num(rows[0]?.balance));
  }

  async recordOwnerCash(
    user: TenantContext,
    amount: number,
    note?: string,
  ): Promise<{ id: string; amount: number }> {
    if (!(amount > 0)) {
      throw new BadRequestException("Enter an amount greater than zero");
    }
    const name = await this.managerName(user.tenantId, user.userId);
    const now = new Date();
    const saved = await this.ownerCashEntries.save(
      this.ownerCashEntries.create({
        tenantId: user.tenantId,
        recordedByUserId: user.userId,
        recordedByName: name,
        amount: String(roundMoney(amount)),
        note: note?.trim() ?? "",
        recordedAt: now,
      }),
    );
    return { id: saved.id, amount: roundMoney(num(saved.amount)) };
  }

  async report(
    user: TenantContext,
    from: string,
    to: string,
  ): Promise<CashFlowReport> {
    let bounds;
    try {
      bounds = businessPeriodBounds(from, to);
    } catch {
      throw new BadRequestException("Invalid date range");
    }
    const seeAll = this.seesEveryDrawer(user.permissions);
    const managerName = await this.managerName(user.tenantId, user.userId);
    const [
      cashierCashSales,
      collections,
      fundings,
      submissions,
      expenses,
      drawers,
      pendingOwnerPayments,
      tillOpenings,
      tillInjections,
    ] = await Promise.all([
        this.cashierCash(user.tenantId, bounds.from, bounds.to, bounds.startIso, bounds.endIso),
        this.collections(user.tenantId, user.userId, seeAll, bounds.startIso, bounds.endIso),
        this.drawerFundings(user.tenantId, user.userId, seeAll, bounds.startIso, bounds.endIso),
        this.drawerSubmissions(user.tenantId, user.userId, seeAll, bounds.startIso, bounds.endIso),
        this.expenseRows(user.tenantId, user.userId, seeAll, bounds.startIso, bounds.endIso),
        this.drawerBalances(user.tenantId, user.userId, managerName, seeAll),
        this.pendingOwnerPayments(user.tenantId, user.userId, seeAll),
        this.tillOpenings(user.tenantId, user.userId, seeAll, bounds.startIso, bounds.endIso),
        this.tillInjections(user.tenantId, user.userId, seeAll, bounds.startIso, bounds.endIso),
      ]);
    const cashMovements = this.mergeCashMovements(
      collections,
      fundings,
      submissions,
      tillOpenings,
      tillInjections,
    );
    return {
      periodFrom: bounds.from,
      periodTo: bounds.to,
      cashierCashSales,
      collections,
      cashMovements,
      expenses,
      drawers,
      pendingOwnerPayments,
      ownerCashBalance: seeAll
        ? await this.ownerCashBalance(user.tenantId, user.userId)
        : 0,
    };
  }

  async record(
    user: TenantContext,
    body: RecordCashExpenseRequest,
  ): Promise<CashExpenseRow> {
    if (!isCashExpenseCategory(body.category)) {
      throw new BadRequestException("Choose a category");
    }
    if (!(body.amount > 0)) {
      throw new BadRequestException("Enter an amount greater than zero");
    }
    const managerName = await this.managerName(user.tenantId, user.userId);
    const owner = this.seesEveryDrawer(user.permissions);
    const available = owner
      ? await this.ownerCashBalance(user.tenantId, user.userId)
      : (
          await this.drawerBalances(
            user.tenantId,
            user.userId,
            managerName,
            false,
          )
        ).find((row) => row.managerUserId === user.userId)?.balance ?? 0;
    if (expenseExceedsDrawer(body.amount, available)) {
      throw new BadRequestException(expenseOverDrawerMessage(available));
    }
    const now = new Date();
    const row = this.expenses.create({
      tenantId: user.tenantId,
      recordedByUserId: user.userId,
      recordedByName: managerName,
      category: body.category,
      amount: String(body.amount),
      note: body.note?.trim() ?? "",
      occurredAt: now,
    });
    const saved = await this.expenses.save(row);
    const amount = roundMoney(num(saved.amount));
    await this.activityLog.logFromContext({
      tenantId: user.tenantId,
      eventType: "cash_expense.recorded",
      actorUserId: user.userId,
      summary: `Recorded ${body.category} of Rs ${formatMoney(amount)}`,
      metadata: {
        expenseId: saved.id,
        category: body.category,
        amount,
      },
    });
    return {
      id: saved.id,
      at: saved.occurredAt.toISOString(),
      managerUserId: saved.recordedByUserId,
      managerName: saved.recordedByName || managerName,
      category: body.category,
      amount,
      note: saved.note,
    };
  }

  async recordOpening(
    user: TenantContext,
    body: RecordManagerDrawerOpeningRequest,
  ): Promise<{ id: string }> {
    if (!(body.amount > 0)) {
      throw new BadRequestException("Enter an amount greater than zero");
    }
    const approver = await this.totp.verifyOwnerApprovalCode(
      user.tenantId,
      body.approvalCode,
    );
    const ownerCash = await this.ownerCashBalance(user.tenantId, user.userId);
    if (expenseExceedsDrawer(body.amount, ownerCash)) {
      throw new BadRequestException(expenseOverDrawerMessage(ownerCash));
    }
    const managers = await this.listPeople(
      user.tenantId,
      "till.manage",
      "web.access",
    );
    const manager = managers.find((row) => row.id === body.managerUserId);
    if (!manager) {
      throw new BadRequestException("Choose a manager");
    }
    const openerName = await this.managerName(user.tenantId, user.userId);
    const managerName = manager.fullName.trim() || manager.username;
    const now = new Date();
    const saved = await this.openings.save(
      this.openings.create({
        id: randomUUID(),
        tenantId: user.tenantId,
        managerUserId: manager.id,
        managerName,
        amount: String(body.amount),
        openedByUserId: user.userId,
        openedByName: openerName,
        openedAt: now,
      }),
    );
    const amount = roundMoney(body.amount);
    const approvalNote =
      approver.userId !== user.userId
        ? ` (approved by ${approver.displayName})`
        : "";
    await this.activityLog.logFromContext({
      tenantId: user.tenantId,
      eventType: "drawer.opened",
      actorUserId: user.userId,
      supervisorUserId: approver.userId,
      subjectUserId: manager.id,
      summary: `${openerName} funded ${managerName}'s drawer with Rs ${formatMoney(amount)}${approvalNote}`,
      metadata: {
        openingId: saved.id,
        managerUserId: manager.id,
        amount,
        approvedByUserId: approver.userId,
        approvedByName: approver.displayName,
      },
    });
    return { id: saved.id };
  }

  async recordSubmission(
    user: TenantContext,
    requestedAmount: number,
  ): Promise<{ id: string; amount: number }> {
    const managerName = await this.managerName(user.tenantId, user.userId);
    const drawers = await this.drawerBalances(
      user.tenantId,
      user.userId,
      managerName,
      false,
    );
    const balance =
      drawers.find((row) => row.managerUserId === user.userId)?.balance ?? 0;
    if (
      !(requestedAmount > 0) ||
      !(balance > 0) ||
      expenseExceedsDrawer(requestedAmount, balance)
    ) {
      throw new BadRequestException(
        balance > 0
          ? `Submit no more than the drawer balance of Rs ${formatMoney(balance)}`
          : "There is no cash to submit",
      );
    }
    const amount = roundMoney(requestedAmount);
    const now = new Date();
    const saved = await this.submissions.save(
      this.submissions.create({
        id: randomUUID(),
        tenantId: user.tenantId,
        managerUserId: user.userId,
        managerName,
        amount: String(amount),
        submittedAt: now,
        status: "pending",
      }),
    );
    await this.activityLog.logFromContext({
      tenantId: user.tenantId,
      eventType: "drawer.submitted",
      actorUserId: user.userId,
      summary: `${managerName} submitted Rs ${formatMoney(amount)} cash to the owner (pending approval)`,
      metadata: {
        submissionId: saved.id,
        amount,
      },
    });
    return { id: saved.id, amount };
  }

  async acceptSubmission(
    user: TenantContext,
    submissionId: string,
  ): Promise<{ id: string; amount: number }> {
    const row = await this.submissions.findOne({
      where: { id: submissionId, tenantId: user.tenantId },
    });
    if (!row) throw new NotFoundException();
    if (row.status !== "pending") {
      throw new BadRequestException("This submission is not pending");
    }
    const resolverName = await this.managerName(user.tenantId, user.userId);
    const now = new Date();
    row.status = "accepted";
    row.resolvedAt = now;
    row.resolvedByUserId = user.userId;
    row.resolvedByName = resolverName;
    await this.submissions.save(row);
    const amount = roundMoney(num(row.amount));
    const managerName = row.managerName?.trim() || "Manager";
    await this.activityLog.logFromContext({
      tenantId: user.tenantId,
      eventType: "drawer.submission_accepted",
      actorUserId: user.userId,
      subjectUserId: row.managerUserId,
      summary: `${resolverName} accepted Rs ${formatMoney(amount)} from ${managerName}`,
      metadata: { submissionId: row.id, amount },
    });
    return { id: row.id, amount };
  }

  async rejectSubmission(
    user: TenantContext,
    submissionId: string,
  ): Promise<{ id: string; amount: number }> {
    const row = await this.submissions.findOne({
      where: { id: submissionId, tenantId: user.tenantId },
    });
    if (!row) throw new NotFoundException();
    if (row.status !== "pending") {
      throw new BadRequestException("This submission is not pending");
    }
    const resolverName = await this.managerName(user.tenantId, user.userId);
    const now = new Date();
    row.status = "rejected";
    row.resolvedAt = now;
    row.resolvedByUserId = user.userId;
    row.resolvedByName = resolverName;
    await this.submissions.save(row);
    const amount = roundMoney(num(row.amount));
    const managerName = row.managerName?.trim() || "Manager";
    await this.activityLog.logFromContext({
      tenantId: user.tenantId,
      eventType: "drawer.submission_rejected",
      actorUserId: user.userId,
      subjectUserId: row.managerUserId,
      summary: `${resolverName} rejected Rs ${formatMoney(amount)} from ${managerName}`,
      metadata: { submissionId: row.id, amount },
    });
    return { id: row.id, amount };
  }

  async pendingOwnerPayments(
    tenantId: string,
    userId: string,
    seeAll: boolean,
  ): Promise<PendingOwnerPaymentRow[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        submitted_at: Date;
        manager_user_id: string;
        manager_name: string;
        amount: string;
      }[]
    >(
      `select s.id,
              s.submitted_at,
              s.manager_user_id,
              coalesce(nullif(trim(s.manager_name), ''), 'Manager') as manager_name,
              s.amount
       from manager_drawer_submissions s
       where s.tenant_id = $1
         and s.status = 'pending'
         and ($2::boolean or s.manager_user_id = $3)
       order by s.submitted_at desc`,
      [tenantId, seeAll, userId],
    );
    return rows.map((row) => ({
      id: row.id,
      submittedAt: new Date(row.submitted_at).toISOString(),
      managerUserId: row.manager_user_id,
      managerName: row.manager_name?.trim() || "Manager",
      amount: roundMoney(num(row.amount)),
      status: "pending" as const,
    }));
  }

  async submissionsToday(
    tenantId: string,
    today: string,
  ): Promise<CashSubmissionToday[]> {
    const rows = await this.dataSource.query<
      { manager_user_id: string; manager_name: string; amount: string }[]
    >(
      `select s.manager_user_id,
              max(s.manager_name) as manager_name,
              coalesce(sum(s.amount), 0) as amount
       from manager_drawer_submissions s
       where s.tenant_id = $1
         and s.status = 'accepted'
         and date(coalesce(s.resolved_at, s.submitted_at)) = $2::date
       group by s.manager_user_id
       order by max(s.manager_name)`,
      [tenantId, today],
    );
    return rows.map((row) => ({
      managerUserId: row.manager_user_id,
      managerName: row.manager_name?.trim() || "Manager",
      amount: roundMoney(num(row.amount)),
    }));
  }

  async submissionsByManager(tenantId: string): Promise<CashSubmissionToday[]> {
    const rows = await this.dataSource.query<
      { manager_user_id: string; manager_name: string; amount: string }[]
    >(
      `select s.manager_user_id,
              max(s.manager_name) as manager_name,
              coalesce(sum(s.amount), 0) as amount
       from manager_drawer_submissions s
       where s.tenant_id = $1
         and s.status = 'accepted'
       group by s.manager_user_id
       order by max(s.manager_name)`,
      [tenantId],
    );
    return rows.map((row) => ({
      managerUserId: row.manager_user_id,
      managerName: row.manager_name?.trim() || "Manager",
      amount: roundMoney(num(row.amount)),
    }));
  }

  async listPeople(
    tenantId: string,
    permissionKey: string,
    excludePermissionKey?: string,
  ): Promise<DrawerPerson[]> {
    const rows = await this.dataSource.query<
      { id: string; full_name: string; username: string }[]
    >(
      `select distinct u.id, u.full_name, u.username
       from users u
       join user_roles ur on ur.user_id = u.id and ur.tenant_id = u.tenant_id
       join role_permissions rp on rp.role_id = ur.role_id
       join permissions p on p.id = rp.permission_id
       where u.tenant_id = $1
         and u.is_active = true
         and p.key = $2
         and (
           $3::text is null
           or not exists (
             select 1
             from user_roles ur2
             join role_permissions rp2 on rp2.role_id = ur2.role_id
             join permissions p2 on p2.id = rp2.permission_id
             where ur2.user_id = u.id
               and ur2.tenant_id = u.tenant_id
               and p2.key = $3
           )
         )
       order by u.full_name`,
      [tenantId, permissionKey, excludePermissionKey ?? null],
    );
    return rows.map((row) => ({
      id: row.id,
      fullName: row.full_name,
      username: row.username,
    }));
  }

  async drawerBalances(
    tenantId: string,
    userId: string,
    managerName: string,
    seeAll: boolean,
  ): Promise<ManagerDrawerBalance[]> {
    const signedInName = managerName.trim()
      ? managerName.trim()
      : await this.managerName(tenantId, userId);
    let collected: {
      manager_user_id: string;
      manager_name: string;
      named_at: string | Date | null;
      collected: string;
    }[];
    try {
      collected = await this.dataSource.query(
        `select w.withdrawn_by_user_id as manager_user_id,
                max(coalesce(nullif(trim(u.full_name), ''), nullif(trim(u.username), ''), 'Manager')) as manager_name,
                max(w.created_at) as named_at,
                coalesce(sum(w.withdrawal_total), 0) as collected
         from till_withdrawals w
         left join users u
           on u.id = w.withdrawn_by_user_id
          and u.tenant_id = w.tenant_id
         where w.tenant_id = $1
           and ($2::boolean or w.withdrawn_by_user_id = $3)
           and (
             $2::boolean = false
             or not exists (
               select 1 from till_sessions ts
               where ts.tenant_id = w.tenant_id
                 and ts.user_id = w.withdrawn_by_user_id
             )
           )
         group by w.withdrawn_by_user_id`,
        [tenantId, seeAll, userId],
      );
      // #region agent log
      fetch("http://127.0.0.1:7833/ingest/5c639e3b-d485-4142-8cf3-71119b248855",{method:"POST",headers:{"Content-Type":"application/json","X-Debug-Session-Id":"5b973a"},body:JSON.stringify({sessionId:"5b973a",runId:"post-fix",hypothesisId:"A",location:"cash-flow.service.ts:drawerBalances",message:"collected query used users.full_name",data:{rowCount:collected.length,seeAll},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
    } catch (err) {
      // #region agent log
      fetch("http://127.0.0.1:7833/ingest/5c639e3b-d485-4142-8cf3-71119b248855",{method:"POST",headers:{"Content-Type":"application/json","X-Debug-Session-Id":"5b973a"},body:JSON.stringify({sessionId:"5b973a",runId:"post-fix",hypothesisId:"A",location:"cash-flow.service.ts:drawerBalances",message:"collected query failed",data:{error:err instanceof Error?err.message:"unknown"},timestamp:Date.now()})}).catch(()=>{});
      // #endregion
      throw err;
    }
    const spent = await this.dataSource.query<
      {
        manager_user_id: string;
        manager_name: string;
        named_at: string | Date | null;
        expenses: string;
      }[]
    >(
      `select e.recorded_by_user_id as manager_user_id,
              max(coalesce(nullif(trim(e.recorded_by_name), ''), nullif(trim(u.full_name), ''), nullif(trim(u.username), ''), 'Manager')) as manager_name,
              max(e.created_at) as named_at,
              coalesce(sum(e.amount), 0) as expenses
       from cash_expenses e
       left join users u
         on u.id = e.recorded_by_user_id
        and u.tenant_id = e.tenant_id
       where e.tenant_id = $1
         and ($2::boolean or e.recorded_by_user_id = $3)
         and (not $2::boolean or e.recorded_by_user_id <> $3)
         and (
           $2::boolean = false
           or not exists (
             select 1 from till_sessions ts
             where ts.tenant_id = e.tenant_id
               and ts.user_id = e.recorded_by_user_id
           )
         )
       group by e.recorded_by_user_id`,
      [tenantId, seeAll, userId],
    );
    const openings = await this.dataSource.query<
      {
        manager_user_id: string;
        manager_name: string;
        named_at: string | Date | null;
        opening_float: string;
      }[]
    >(
      `select o.manager_user_id as manager_user_id,
              max(coalesce(nullif(trim(o.manager_name), ''), nullif(trim(u.full_name), ''), nullif(trim(u.username), ''), 'Manager')) as manager_name,
              max(o.created_at) as named_at,
              coalesce(sum(o.amount), 0) as opening_float
       from manager_drawer_openings o
       left join users u
         on u.id = o.manager_user_id
        and u.tenant_id = o.tenant_id
       where o.tenant_id = $1
         and ($2::boolean or o.manager_user_id = $3)
         and (
           $2::boolean = false
           or not exists (
             select 1 from till_sessions ts
             where ts.tenant_id = o.tenant_id
               and ts.user_id = o.manager_user_id
           )
         )
       group by o.manager_user_id`,
      [tenantId, seeAll, userId],
    );
    const tillSessionFloats = await this.dataSource.query<
      {
        manager_user_id: string;
        session_floats: string;
      }[]
    >(
      `select t.funded_by_user_id as manager_user_id,
              coalesce(sum(t.opening_balance), 0) as session_floats
       from till_sessions t
       where t.tenant_id = $1
         and t.funded_by_user_id is not null
         and ($2::boolean or t.funded_by_user_id = $3)
         and (
           $2::boolean = false
           or not exists (
             select 1 from till_sessions ts
             where ts.tenant_id = t.tenant_id
               and ts.user_id = t.funded_by_user_id
           )
         )
       group by t.funded_by_user_id`,
      [tenantId, seeAll, userId],
    );
    const tillInjectionFloats = await this.dataSource.query<
      {
        manager_user_id: string;
        injection_floats: string;
      }[]
    >(
      `select i.funded_by_user_id as manager_user_id,
              coalesce(sum(i.amount), 0) as injection_floats
       from till_cash_injections i
       where i.tenant_id = $1
         and ($2::boolean or i.funded_by_user_id = $3)
         and (
           $2::boolean = false
           or not exists (
             select 1 from till_sessions ts
             where ts.tenant_id = i.tenant_id
               and ts.user_id = i.funded_by_user_id
           )
         )
       group by i.funded_by_user_id`,
      [tenantId, seeAll, userId],
    );
    const tillFloatParts = new Map<string, number>();
    const addTillFloatPart = (managerUserId: string, part: number) => {
      tillFloatParts.set(
        managerUserId,
        num(tillFloatParts.get(managerUserId)) + num(part),
      );
    };
    for (const row of tillSessionFloats) {
      addTillFloatPart(row.manager_user_id, num(row.session_floats));
    }
    for (const row of tillInjectionFloats) {
      addTillFloatPart(row.manager_user_id, num(row.injection_floats));
    }
    const tillFloats = [...tillFloatParts.entries()].map(
      ([manager_user_id, till_floats]) => ({
        manager_user_id,
        till_floats: String(till_floats),
      }),
    );
    const submissions = await this.dataSource.query<
      {
        manager_user_id: string;
        manager_name: string;
        named_at: string | Date | null;
        submitted: string;
      }[]
    >(
      `select s.manager_user_id as manager_user_id,
              max(coalesce(nullif(trim(s.manager_name), ''), nullif(trim(u.full_name), ''), nullif(trim(u.username), ''), 'Manager')) as manager_name,
              max(s.submitted_at) as named_at,
              coalesce(sum(s.amount), 0) as submitted
       from manager_drawer_submissions s
       left join users u
         on u.id = s.manager_user_id
        and u.tenant_id = s.tenant_id
       where s.tenant_id = $1
         and s.status in ('pending', 'accepted')
         and ($2::boolean or s.manager_user_id = $3)
         and (
           $2::boolean = false
           or not exists (
             select 1 from till_sessions ts
             where ts.tenant_id = s.tenant_id
               and ts.user_id = s.manager_user_id
           )
         )
       group by s.manager_user_id`,
      [tenantId, seeAll, userId],
    );
    // #region agent log
    fetch("http://127.0.0.1:7833/ingest/5c639e3b-d485-4142-8cf3-71119b248855",{method:"POST",headers:{"Content-Type":"application/json","X-Debug-Session-Id":"5b973a"},body:JSON.stringify({sessionId:"5b973a",runId:"post-fix",hypothesisId:"B",location:"cash-flow.service.ts:drawerBalances",message:"expense opening and submission queries finished",data:{expenses:spent.length,openings:openings.length,tillFloats:tillFloats.length,submissions:submissions.length},timestamp:Date.now()})}).catch(()=>{});
    // #endregion
    const map = new Map<
      string,
      {
        name: string;
        namedAt: string;
        openingFloat: number;
        collected: number;
        expenses: number;
        tillFloats: number;
        submitted: number;
      }
    >();
    const namedAtOf = (value: string | Date | null | undefined): string => {
      if (value instanceof Date) return value.toISOString();
      return value ? String(value) : "";
    };
    const touch = (id: string, name: string, namedAt: string) => {
      const trimmed = name.trim();
      const current = map.get(id) ?? {
        name: trimmed || "Manager",
        namedAt,
        openingFloat: 0,
        collected: 0,
        expenses: 0,
        tillFloats: 0,
        submitted: 0,
      };
      const laterName =
        seeAll && trimmed && namedAt && namedAt >= current.namedAt;
      if (trimmed && (current.name === "Manager" || laterName)) {
        current.name = trimmed;
        if (namedAt) current.namedAt = namedAt;
      }
      map.set(id, current);
      return current;
    };
    for (const row of collected) {
      touch(
        row.manager_user_id,
        row.manager_name,
        namedAtOf(row.named_at),
      ).collected = num(row.collected);
    }
    for (const row of spent) {
      touch(
        row.manager_user_id,
        row.manager_name,
        namedAtOf(row.named_at),
      ).expenses = num(row.expenses);
    }
    for (const row of openings) {
      touch(
        row.manager_user_id,
        row.manager_name,
        namedAtOf(row.named_at),
      ).openingFloat = num(row.opening_float);
    }
    for (const row of tillFloats) {
      touch(row.manager_user_id, "", "").tillFloats = num(row.till_floats);
    }
    for (const row of submissions) {
      touch(
        row.manager_user_id,
        row.manager_name,
        namedAtOf(row.named_at),
      ).submitted = num(row.submitted);
    }
    if (!seeAll && userId && !map.has(userId)) {
      map.set(userId, {
        name: signedInName,
        namedAt: "",
        openingFloat: 0,
        collected: 0,
        expenses: 0,
        tillFloats: 0,
        submitted: 0,
      });
    }
    return [...map.entries()]
      .map(([managerUserId, row]) => ({
        managerUserId,
        managerName: row.name,
        openingFloat: roundMoney(row.openingFloat),
        collected: roundMoney(row.collected),
        expenses: roundMoney(row.expenses),
        tillFloats: roundMoney(row.tillFloats),
        submitted: roundMoney(row.submitted),
        balance: managerDrawerBalance(row),
      }))
      .sort((a, b) => a.managerName.localeCompare(b.managerName));
  }

  private async managerName(tenantId: string, userId: string): Promise<string> {
    const user = await this.users.findOne({ where: { id: userId, tenantId } });
    return user?.fullName?.trim() || user?.username || "Manager";
  }

  private async cashierCash(
    tenantId: string,
    from: string,
    to: string,
    startIso: string,
    endIso: string,
  ): Promise<CashierCashSaleRow[]> {
    const sales = await this.dataSource.query<
      { cashier_user_id: string; cashier_name: string; cash_sales: string }[]
    >(
      `select coalesce(s.posted_by::text, '') as cashier_user_id,
              max(coalesce(nullif(s.posted_by_name, ''), nullif(u.full_name, ''), 'Cashier')) as cashier_name,
              coalesce(sum(p.amount), 0) as cash_sales
       from sale_payments p
       join sales s on s.id = p.sale_id and s.tenant_id = p.tenant_id
       left join users u on u.id = s.posted_by and u.tenant_id = s.tenant_id
       where p.tenant_id = $1
         and p.method = 'CASH'
         and s.status = 'POSTED'
         and s.posted_at >= $2::timestamptz
         and s.posted_at < $3::timestamptz
       group by coalesce(s.posted_by::text, '')`,
      [tenantId, startIso, endIso],
    );
    const refunds = await this.dataSource.query<
      { cashier_user_id: string; cashier_name: string; cash_refunds: string }[]
    >(
      `select coalesce(s.posted_by::text, '') as cashier_user_id,
              max(coalesce(nullif(s.posted_by_name, ''), nullif(u.full_name, ''), 'Cashier')) as cashier_name,
              coalesce(sum(r.refund_total), 0) as cash_refunds
       from sale_returns r
       join sales s on s.id = r.sale_id and s.tenant_id = r.tenant_id
       left join users u on u.id = s.posted_by and u.tenant_id = s.tenant_id
       where r.tenant_id = $1
         and r.refund_method = 'CASH'
         and r.status in ('POSTED', 'COMPLETED')
         and r.return_date >= $2::date
         and r.return_date <= $3::date
       group by coalesce(s.posted_by::text, '')`,
      [tenantId, from, to],
    );
    const map = new Map<
      string,
      { name: string; cashSales: number; cashRefunds: number }
    >();
    const touch = (id: string, name: string) => {
      const current = map.get(id) ?? {
        name: name.trim() || "Cashier",
        cashSales: 0,
        cashRefunds: 0,
      };
      if (name.trim() && current.name === "Cashier") current.name = name.trim();
      map.set(id, current);
      return current;
    };
    for (const row of sales) {
      touch(row.cashier_user_id, row.cashier_name).cashSales = num(row.cash_sales);
    }
    for (const row of refunds) {
      touch(row.cashier_user_id, row.cashier_name).cashRefunds = num(
        row.cash_refunds,
      );
    }
    return [...map.entries()]
      .map(([cashierUserId, row]) => ({
        cashierUserId,
        cashierName: row.name,
        cashSales: roundMoney(row.cashSales),
        cashRefunds: roundMoney(row.cashRefunds),
        netCash: roundMoney(row.cashSales - row.cashRefunds),
      }))
      .sort((a, b) => b.netCash - a.netCash);
  }

  private async collections(
    tenantId: string,
    userId: string,
    seeAll: boolean,
    startIso: string,
    endIso: string,
  ): Promise<CashCollectionRow[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        created_at: Date;
        kind: string;
        withdrawal_total: string;
        manager_user_id: string;
        manager_name: string;
        cashier_user_id: string;
        cashier_name: string;
      }[]
    >(
      `select w.id,
              w.created_at,
              w.kind,
              w.withdrawal_total,
              w.withdrawn_by_user_id as manager_user_id,
              coalesce(nullif(mu.full_name, ''), nullif(mu.username, ''), 'Manager') as manager_name,
              coalesce(ts.user_id::text, '') as cashier_user_id,
              coalesce(nullif(cu.full_name, ''), nullif(cu.username, ''), nullif(ts.till_name, ''), 'Cashier') as cashier_name
       from till_withdrawals w
       left join till_sessions ts on ts.id = w.till_session_id
       left join users mu on mu.id = w.withdrawn_by_user_id and mu.tenant_id = w.tenant_id
       left join users cu on cu.id = ts.user_id and cu.tenant_id = w.tenant_id
       where w.tenant_id = $1
         and w.created_at >= $2::timestamptz
         and w.created_at < $3::timestamptz
         and ($4::boolean or w.withdrawn_by_user_id = $5)
       order by w.created_at desc`,
      [tenantId, startIso, endIso, seeAll, userId],
    );
    return rows.map((row) => ({
      id: row.id,
      at: new Date(row.created_at).toISOString(),
      managerUserId: row.manager_user_id,
      managerName: row.manager_name,
      cashierUserId: row.cashier_user_id,
      cashierName: row.cashier_name,
      status: (row.kind === "partial" ? "partial" : "full") as
        | "full"
        | "partial",
      amount: roundMoney(num(row.withdrawal_total)),
    }));
  }

  private async drawerFundings(
    tenantId: string,
    userId: string,
    seeAll: boolean,
    startIso: string,
    endIso: string,
  ): Promise<CashMovementRow[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        opened_at: Date;
        manager_user_id: string;
        manager_name: string;
        amount: string;
      }[]
    >(
      `select o.id,
              o.opened_at,
              o.manager_user_id,
              coalesce(nullif(trim(o.manager_name), ''), 'Manager') as manager_name,
              o.amount
       from manager_drawer_openings o
       where o.tenant_id = $1
         and o.opened_at >= $2::timestamptz
         and o.opened_at < $3::timestamptz
         and ($4::boolean or o.manager_user_id = $5)
       order by o.opened_at desc`,
      [tenantId, startIso, endIso, seeAll, userId],
    );
    return rows.map((row) => ({
      id: row.id,
      at: new Date(row.opened_at).toISOString(),
      kind: "drawer_funding" as const,
      managerUserId: row.manager_user_id,
      managerName: row.manager_name?.trim() || "Manager",
      counterpartyName: "Owner",
      ownerSide: "out" as const,
      managerSide: "in" as const,
      amount: roundMoney(num(row.amount)),
    }));
  }

  private async drawerSubmissions(
    tenantId: string,
    userId: string,
    seeAll: boolean,
    startIso: string,
    endIso: string,
  ): Promise<CashMovementRow[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        submitted_at: Date;
        resolved_at: Date | null;
        manager_user_id: string;
        manager_name: string;
        amount: string;
      }[]
    >(
      `select s.id,
              s.submitted_at,
              s.resolved_at,
              s.manager_user_id,
              coalesce(nullif(trim(s.manager_name), ''), 'Manager') as manager_name,
              s.amount
       from manager_drawer_submissions s
       where s.tenant_id = $1
         and s.status = 'accepted'
         and coalesce(s.resolved_at, s.submitted_at) >= $2::timestamptz
         and coalesce(s.resolved_at, s.submitted_at) < $3::timestamptz
         and ($4::boolean or s.manager_user_id = $5)
       order by coalesce(s.resolved_at, s.submitted_at) desc`,
      [tenantId, startIso, endIso, seeAll, userId],
    );
    return rows.map((row) => ({
      id: row.id,
      at: new Date(row.resolved_at ?? row.submitted_at).toISOString(),
      kind: "drawer_submission" as const,
      managerUserId: row.manager_user_id,
      managerName: row.manager_name?.trim() || "Manager",
      counterpartyName: "Owner",
      ownerSide: "in" as const,
      managerSide: "out" as const,
      amount: roundMoney(num(row.amount)),
    }));
  }

  private async tillOpenings(
    tenantId: string,
    userId: string,
    seeAll: boolean,
    startIso: string,
    endIso: string,
  ): Promise<CashMovementRow[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        at: Date;
        funded_by_user_id: string;
        manager_name: string;
        cashier_name: string;
        opening_balance: string;
      }[]
    >(
      `select ts.id,
              coalesce(ts.approved_at, ts.opened_at, ts.created_at) as at,
              ts.funded_by_user_id,
              coalesce(
                nullif(trim(fu.full_name), ''),
                nullif(trim(fu.username), ''),
                'Manager'
              ) as manager_name,
              coalesce(
                nullif(trim(cu.full_name), ''),
                nullif(trim(cu.username), ''),
                nullif(trim(ts.till_name), ''),
                'Cashier'
              ) as cashier_name,
              ts.opening_balance
       from till_sessions ts
       left join users fu
         on fu.id = ts.funded_by_user_id and fu.tenant_id = ts.tenant_id
       left join users cu on cu.id = ts.user_id and cu.tenant_id = ts.tenant_id
       where ts.tenant_id = $1
         and ts.funded_by_user_id is not null
         and ts.opening_balance > 0
         and coalesce(ts.approved_at, ts.opened_at, ts.created_at) >= $2::timestamptz
         and coalesce(ts.approved_at, ts.opened_at, ts.created_at) < $3::timestamptz
         and ($4::boolean or ts.funded_by_user_id = $5)
       order by coalesce(ts.approved_at, ts.opened_at, ts.created_at) desc`,
      [tenantId, startIso, endIso, seeAll, userId],
    );
    return rows.map((row) => ({
      id: row.id,
      at: new Date(row.at).toISOString(),
      kind: "till_opening" as const,
      managerUserId: row.funded_by_user_id,
      managerName: row.manager_name?.trim() || "Manager",
      counterpartyName: row.cashier_name?.trim() || "Cashier",
      ownerSide: null,
      managerSide: "out" as const,
      amount: roundMoney(num(row.opening_balance)),
    }));
  }

  private async tillInjections(
    tenantId: string,
    userId: string,
    seeAll: boolean,
    startIso: string,
    endIso: string,
  ): Promise<CashMovementRow[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        created_at: Date;
        funded_by_user_id: string;
        funded_by_name: string;
        cashier_name: string;
        amount: string;
      }[]
    >(
      `select i.id,
              i.created_at,
              i.funded_by_user_id,
              i.funded_by_name,
              coalesce(
                nullif(trim(cu.full_name), ''),
                nullif(trim(cu.username), ''),
                nullif(trim(ts.till_name), ''),
                'Cashier'
              ) as cashier_name,
              i.amount
       from till_cash_injections i
       join till_sessions ts
         on ts.id = i.till_session_id and ts.tenant_id = i.tenant_id
       left join users cu on cu.id = ts.user_id and cu.tenant_id = ts.tenant_id
       where i.tenant_id = $1
         and i.created_at >= $2::timestamptz
         and i.created_at < $3::timestamptz
         and ($4::boolean or i.funded_by_user_id = $5)
       order by i.created_at desc`,
      [tenantId, startIso, endIso, seeAll, userId],
    );
    return rows.map((row) => ({
      id: row.id,
      at: new Date(row.created_at).toISOString(),
      kind: "till_cash_injection" as const,
      managerUserId: row.funded_by_user_id,
      managerName: row.funded_by_name?.trim() || "Manager",
      counterpartyName: row.cashier_name?.trim() || "Cashier",
      ownerSide: null,
      managerSide: "out" as const,
      amount: roundMoney(num(row.amount)),
    }));
  }

  private mergeCashMovements(
    collections: CashCollectionRow[],
    fundings: CashMovementRow[],
    submissions: CashMovementRow[],
    tillOpenings: CashMovementRow[],
    tillInjections: CashMovementRow[],
  ): CashMovementRow[] {
    const fromCollections: CashMovementRow[] = collections.map((row) => ({
      id: row.id,
      at: row.at,
      kind: "till_collection",
      managerUserId: row.managerUserId,
      managerName: row.managerName,
      counterpartyName: row.cashierName,
      ownerSide: null,
      managerSide: "in",
      amount: row.amount,
      status: row.status,
    }));
    return [
      ...fromCollections,
      ...fundings,
      ...submissions,
      ...tillOpenings,
      ...tillInjections,
    ].sort((a, b) => b.at.localeCompare(a.at));
  }

  private async expenseRows(
    tenantId: string,
    userId: string,
    seeAll: boolean,
    startIso: string,
    endIso: string,
  ): Promise<CashExpenseRow[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        occurred_at: Date;
        manager_user_id: string;
        manager_name: string;
        category: string;
        amount: string;
        note: string;
      }[]
    >(
      `select e.id,
              e.occurred_at,
              e.recorded_by_user_id as manager_user_id,
              coalesce(nullif(trim(e.recorded_by_name), ''), nullif(trim(u.full_name), ''), '—') as manager_name,
              e.category,
              e.amount,
              e.note
       from cash_expenses e
       left join users u on u.id = e.recorded_by_user_id and u.tenant_id = e.tenant_id
       where e.tenant_id = $1
         and e.occurred_at >= $2::timestamptz
         and e.occurred_at < $3::timestamptz
         and ($4::boolean or e.recorded_by_user_id = $5)
       order by e.occurred_at desc`,
      [tenantId, startIso, endIso, seeAll, userId],
    );
    return rows.map((row) => {
      const category: CashExpenseCategory = isCashExpenseCategory(row.category)
        ? row.category
        : "Other";
      return {
        id: row.id,
        at: new Date(row.occurred_at).toISOString(),
        managerUserId: row.manager_user_id,
        managerName: row.manager_name?.trim() || "—",
        category,
        amount: roundMoney(num(row.amount)),
        note: row.note ?? "",
      };
    });
  }
}
