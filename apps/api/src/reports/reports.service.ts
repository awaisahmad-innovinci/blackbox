import { ForbiddenException, Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import {
  COST_MISSING,
  REPORT_DEFS,
  businessDateIso,
  businessDayStartUtc,
  canViewReport,
  reportsForPermissions,
  type ReportColumn,
  type ReportQuery,
  type ReportResult,
  type ReportRow,
} from "@blackbox/shared";
import { DataSource } from "typeorm";
import type { TenantContext } from "../common/tenant-context";
import { FixedTenantContext } from "../inventory/common/fixed-tenant.context";

type Row = Record<string, unknown>;
type Win = {
  tenantId: string;
  from: string;
  to: string;
  dFrom: string;
  dTo: string;
  productId: string;
  categoryId: string;
  cashierId: string;
  vendorId: string;
};

export type StoreReportFilterOption = { id: string; name: string };
export type StoreReportFilters = {
  products: StoreReportFilterOption[];
  categories: StoreReportFilterOption[];
  cashiers: StoreReportFilterOption[];
  vendors: StoreReportFilterOption[];
};

const UNCATEGORIZED_CATEGORY_ID = "__none__";
const PCS = `(case when l.sell_unit = 'box' then coalesce(nullif(s2.units_per_purchase_unit, 0), 1) else 1 end)`;
const PRODUCT = `trim(p.name || case when coalesce(s2.variant_name, '') != '' then ' ' || s2.variant_name else '' end)`;
const PK_DATE = (col: string) => `(${col} AT TIME ZONE 'Asia/Karachi')::date`;
const PK_SLOT_HOUR = (col: string) => `to_char(${col} AT TIME ZONE 'Asia/Karachi', 'HH24')`;
const PK_DATETIME = (col: string) => `to_char(${col} AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD HH24:MI')`;
const FLOOR_QTY = `coalesce((select sum(fi.quantity) from inventory_out_items fi
                    where fi.product_sku_id = s2.id and fi.tenant_id = s2.tenant_id), 0)`;
const ACTIVE_SKU = `s2.tenant_id = $1 and s2.status = 'active' and s2.deleted_at is null and p.deleted_at is null and s2.track_inventory = true`;
const STOCK_IN = `('OPENING_BALANCE','PURCHASE_RECEIPT','TRANSFER_IN','SALE_RETURN','INVENTORY_OUT_RETURN')`;

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));
const str = (v: unknown) => {
  if (v == null) return "";
  if (v instanceof Date) {
    const year = v.getFullYear();
    const month = String(v.getMonth() + 1).padStart(2, "0");
    const day = String(v.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(v);
};

function col(key: string, label: string, type: ReportColumn["type"] = "text"): ReportColumn {
  return { key, label, type };
}

function sumRow(columns: ReportColumn[], rows: ReportRow[], keys: string[]): ReportRow {
  const total: ReportRow = { [columns[0]!.key]: "Total" };
  for (const key of keys) {
    total[key] = r2(rows.reduce((acc, row) => acc + (typeof row[key] === "number" ? (row[key] as number) : 0), 0));
  }
  return total;
}

function result(q: ReportQuery, columns: ReportColumn[], rows: ReportRow[], totals: ReportRow | null, note?: string): ReportResult {
  const def = REPORT_DEFS.find((d) => d.kind === q.kind)!;
  return {
    kind: q.kind,
    title: def.label,
    dateFrom: def.period ? q.dateFrom : "",
    dateTo: def.period ? q.dateTo : "",
    columns,
    rows,
    totals: rows.length ? totals : null,
    ...(note ? { note } : {}),
  };
}

@Injectable()
export class ReportsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly fixedTenant: FixedTenantContext,
  ) {}

  async filters(user: TenantContext): Promise<StoreReportFilters> {
    if (reportsForPermissions(user.permissions).length === 0) {
      throw new ForbiddenException("Insufficient permissions");
    }
    const tenantId = this.fixedTenant.tenantId;
    const products = (
      await this.all(
        `select id, name from products
         where tenant_id = $1 and deleted_at is null and status = 'active'
         order by lower(name)`,
        [tenantId],
      )
    ).map((r) => ({ id: str(r.id), name: str(r.name) }));
    const categories = (
      await this.all(
        `select id, name from categories
         where tenant_id = $1 and deleted_at is null and status = 'active'
         order by lower(name)`,
        [tenantId],
      )
    ).map((r) => ({ id: str(r.id), name: str(r.name) }));
    const cashierRows = await this.all(
      `select posted_by::text as id, posted_by_name as name
       from sales
       where tenant_id = $1 and status = 'POSTED' and posted_by is not null
       union all
       select refunded_by::text as id, refunded_by_name as name
       from sale_returns
       where tenant_id = $1 and status = 'COMPLETED' and refunded_by is not null`,
      [tenantId],
    );
    const cashiers = new Map<string, string>();
    for (const row of cashierRows) {
      const id = str(row.id);
      const name = str(row.name).trim();
      const prev = cashiers.get(id);
      if (!prev || prev === "Unknown") cashiers.set(id, name || "Unknown");
    }
    const vendors = (
      await this.all(
        `select id, name from vendors
         where tenant_id = $1 and deleted_at is null and status = 'active'
         order by lower(name)`,
        [tenantId],
      )
    ).map((r) => ({ id: str(r.id), name: str(r.name) }));
    return {
      products,
      categories,
      cashiers: [...cashiers.entries()]
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
      vendors,
    };
  }

  async run(user: TenantContext, raw: Omit<ReportQuery, "dateFrom" | "dateTo"> & { dateFrom?: string; dateTo?: string }): Promise<ReportResult> {
    if (!canViewReport(raw.kind, user.permissions)) {
      throw new ForbiddenException("Insufficient permissions");
    }
    const today = businessDateIso();
    const q: ReportQuery = { ...raw, dateFrom: raw.dateFrom || today, dateTo: raw.dateTo || today };
    switch (q.kind) {
      case "sales-summary":
        return this.salesSummary(q);
      case "sales-by-product":
        return this.salesByProduct(q);
      case "sales-by-category":
        return this.salesByCategory(q);
      case "sales-by-cashier":
        return this.salesByCashier(q);
      case "sales-by-payment":
        return this.salesByPayment(q);
      case "sales-by-time":
        return this.salesByTime(q);
      case "returns-discounts":
        return this.returnsDiscounts(q);
      case "till-closing":
        return this.tillClosing(q);
      case "profit":
        return this.profit(q);
      case "stock-value":
        return this.stockValue(q);
      case "low-stock":
        return this.lowStock(q);
      case "stock-movement":
        return this.stockMovement(q);
      case "slow-moving":
        return this.slowMoving(q);
      case "loss-stolen":
        return this.lossStolen(q);
      case "purchases-by-vendor":
        return this.purchasesByVendor(q);
    }
  }

  private async all(sql: string, params: unknown[] = []): Promise<Row[]> {
    return this.dataSource.query(sql, params);
  }

  private window(q: ReportQuery): Win {
    const next = new Date(`${q.dateTo}T00:00:00.000Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return {
      tenantId: this.fixedTenant.tenantId,
      from: businessDayStartUtc(q.dateFrom),
      to: businessDayStartUtc(next.toISOString().slice(0, 10)),
      dFrom: q.dateFrom,
      dTo: q.dateTo,
      productId: q.productId?.trim() ?? "",
      categoryId: q.categoryId?.trim() ?? "",
      cashierId: q.cashierId?.trim() ?? "",
      vendorId: q.vendorId?.trim() ?? "",
    };
  }

  private async salesSummary(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const sales = await this.all(
      `with sl as (
         select sale_id, sum(quantity * unit_price) as gross, sum(line_total) as net
         from sale_lines where tenant_id = $1 group by sale_id)
       select ${PK_DATE("s.posted_at")} as day, count(*) as bills,
              coalesce(sum(sl.gross), 0) as gross, coalesce(sum(sl.gross - sl.net), 0) as discounts
       from sales s left join sl on sl.sale_id = s.id
       where s.tenant_id = $1 and s.status = 'POSTED' and s.posted_at >= $2 and s.posted_at < $3
       group by day`,
      [w.tenantId, w.from, w.to],
    );
    const returns = await this.all(
      `select to_char(r.return_date, 'YYYY-MM-DD') as day, sum(r.refund_total) as returns
       from sale_returns r
       where r.tenant_id = $1 and r.status = 'COMPLETED' and r.return_date >= $2 and r.return_date <= $3
       group by day`,
      [w.tenantId, w.dFrom, w.dTo],
    );
    const byDay = new Map<string, ReportRow>();
    const ensure = (day: string) => {
      let row = byDay.get(day);
      if (!row) {
        row = { date: day, bills: 0, gross: 0, discounts: 0, returns: 0 };
        byDay.set(day, row);
      }
      return row;
    };
    for (const s of sales) {
      const row = ensure(str(s.day));
      row.bills = num(s.bills);
      row.gross = r2(num(s.gross));
      row.discounts = r2(num(s.discounts));
    }
    for (const r of returns) ensure(str(r.day)).returns = r2(num(r.returns));
    const finish = (row: ReportRow) => {
      const bills = num(row.bills);
      row.net = r2(num(row.gross) - num(row.discounts) - num(row.returns));
      row.average = bills ? r2((num(row.gross) - num(row.discounts)) / bills) : 0;
      return row;
    };
    const rows = [...byDay.values()].sort((a, b) => str(a.date).localeCompare(str(b.date))).map(finish);
    const columns = [
      col("date", "Date"),
      col("bills", "Bills", "number"),
      col("gross", "Total sales", "money"),
      col("discounts", "Discounts", "money"),
      col("returns", "Returns", "money"),
      col("net", "Net sales", "money"),
      col("average", "Average bill", "money"),
    ];
    const totals = finish(sumRow(columns, rows, ["bills", "gross", "discounts", "returns"]));
    return result(q, columns, rows, totals);
  }

  private async salesByProduct(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const rows = (
      await this.all(
        `select ${PRODUCT} as product, s2.sku as sku,
                sum(l.quantity * ${PCS}) as qty, sum(l.line_total) as amount
         from sale_lines l
         join sales s on s.id = l.sale_id
         join product_skus s2 on s2.id = l.product_sku_id
         join products p on p.id = s2.product_id
         where l.tenant_id = $1 and s.tenant_id = $1 and s.status = 'POSTED'
           and s.posted_at >= $2 and s.posted_at < $3
           and ($4 = '' or p.id::text = $4)
         group by l.product_sku_id, p.name, s2.variant_name, s2.sku
         order by amount ${q.sort === "low" ? "asc" : "desc"}, lower(${PRODUCT})`,
        [w.tenantId, w.from, w.to, w.productId],
      )
    ).map((r) => ({ product: str(r.product), sku: str(r.sku), qty: r2(num(r.qty)), amount: r2(num(r.amount)) }));
    const columns = [col("product", "Product"), col("sku", "SKU"), col("qty", "Qty sold (pcs)", "number"), col("amount", "Sales amount", "money")];
    return result(q, columns, rows, sumRow(columns, rows, ["qty", "amount"]));
  }

  private async salesByCategory(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const rows = (
      await this.all(
        `select coalesce(c.name, 'No category') as category,
                sum(l.quantity * ${PCS}) as qty, sum(l.line_total) as amount
         from sale_lines l
         join sales s on s.id = l.sale_id
         join product_skus s2 on s2.id = l.product_sku_id
         join products p on p.id = s2.product_id
         left join categories c on c.id = p.category_id
         where l.tenant_id = $1 and s.tenant_id = $1 and s.status = 'POSTED'
           and s.posted_at >= $2 and s.posted_at < $3
           and (
             $4 = ''
             or ($4 = '${UNCATEGORIZED_CATEGORY_ID}' and p.category_id is null)
             or p.category_id::text = $4
           )
         group by coalesce(c.name, 'No category')
         order by amount desc`,
        [w.tenantId, w.from, w.to, w.categoryId],
      )
    ).map((r) => ({ category: str(r.category), qty: r2(num(r.qty)), amount: r2(num(r.amount)) }));
    const columns = [col("category", "Category"), col("qty", "Qty sold (pcs)", "number"), col("amount", "Sales amount", "money")];
    return result(q, columns, rows, sumRow(columns, rows, ["qty", "amount"]));
  }

  private async salesByCashier(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const sales = await this.all(
      `with sl as (
         select sale_id, sum(quantity * unit_price) as gross, sum(line_total) as net
         from sale_lines where tenant_id = $1 group by sale_id)
       select coalesce(nullif(trim(s.posted_by_name), ''), 'Unknown') as cashier, count(*) as bills,
              coalesce(sum(sl.net), 0) as sales, coalesce(sum(sl.gross - sl.net), 0) as discounts
       from sales s left join sl on sl.sale_id = s.id
       where s.tenant_id = $1 and s.status = 'POSTED' and s.posted_at >= $2 and s.posted_at < $3
         and ($4 = '' or s.posted_by::text = $4)
       group by cashier`,
      [w.tenantId, w.from, w.to, w.cashierId],
    );
    const returns = await this.all(
      `select coalesce(nullif(trim(r.refunded_by_name), ''), 'Unknown') as cashier,
              sum(r.refund_total) as returns
       from sale_returns r
       where r.tenant_id = $1 and r.status = 'COMPLETED' and r.return_date >= $2 and r.return_date <= $3
         and r.refunded_by is not null
         and ($4 = '' or r.refunded_by::text = $4)
       group by cashier`,
      [w.tenantId, w.dFrom, w.dTo, w.cashierId],
    );
    const map = new Map<string, ReportRow>();
    const ensure = (name: string) =>
      map.get(name) ?? map.set(name, { cashier: name, bills: 0, sales: 0, discounts: 0, returns: 0, corrected: 0 }).get(name)!;
    for (const s of sales) {
      Object.assign(ensure(str(s.cashier)), {
        bills: num(s.bills),
        sales: r2(num(s.sales)),
        discounts: r2(num(s.discounts)),
        corrected: 0,
      });
    }
    for (const r of returns) ensure(str(r.cashier)).returns = r2(num(r.returns));
    const rows = [...map.values()].sort((a, b) => num(b.sales) - num(a.sales));
    const columns = [
      col("cashier", "Cashier"),
      col("bills", "Bills", "number"),
      col("sales", "Sales", "money"),
      col("discounts", "Discounts", "money"),
      col("returns", "Returns", "money"),
      col("corrected", "Cancelled / corrected items", "number"),
    ];
    return result(q, columns, rows, sumRow(columns, rows, ["bills", "sales", "discounts", "returns", "corrected"]));
  }

  private async salesByPayment(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const label: Record<string, string> = { CASH: "Cash", CARD: "Card", CREDIT: "Credit / wallet" };
    const rows = (
      await this.all(
        `select pay.method as method, count(distinct s.id) as bills, sum(pay.amount) as amount
         from sale_payments pay join sales s on s.id = pay.sale_id
         where pay.tenant_id = $1 and s.tenant_id = $1 and s.status = 'POSTED'
           and s.posted_at >= $2 and s.posted_at < $3
         group by pay.method order by amount desc`,
        [w.tenantId, w.from, w.to],
      )
    ).map((r) => ({ method: label[str(r.method)] ?? str(r.method), bills: num(r.bills), amount: r2(num(r.amount)) }));
    const columns = [col("method", "Payment method"), col("bills", "Bills", "number"), col("amount", "Amount", "money")];
    return result(q, columns, rows, sumRow(columns, rows, ["amount"]));
  }

  private async salesByTime(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const byHour = q.groupBy !== "day";
    const bucket = byHour ? PK_SLOT_HOUR("s.posted_at") : PK_DATE("s.posted_at");
    const rows = (
      await this.all(
        `with sl as (select sale_id, sum(line_total) as net from sale_lines where tenant_id = $1 group by sale_id)
         select ${bucket} as slot, count(*) as bills, coalesce(sum(sl.net), 0) as sales
         from sales s left join sl on sl.sale_id = s.id
         where s.tenant_id = $1 and s.status = 'POSTED' and s.posted_at >= $2 and s.posted_at < $3
         group by slot order by slot`,
        [w.tenantId, w.from, w.to],
      )
    ).map((r) => {
      const slot = str(r.slot);
      const h = Number(slot);
      const time = byHour
        ? `${String(h % 12 || 12)}${h < 12 ? " am" : " pm"} – ${String((h + 1) % 12 || 12)}${h + 1 < 12 || h + 1 === 24 ? " am" : " pm"}`
        : slot;
      return { time, bills: num(r.bills), sales: r2(num(r.sales)) };
    });
    const columns = [col("time", byHour ? "Hour" : "Day"), col("bills", "Bills", "number"), col("sales", "Sales", "money")];
    return result(q, columns, rows, sumRow(columns, rows, ["bills", "sales"]));
  }

  private async returnsDiscounts(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const returns =
      q.entryType === "discount"
        ? []
        : await this.all(
            `select to_char(r.return_date, 'YYYY-MM-DD') as date, s.sale_number as bill, ${PRODUCT} as product, 'Return' as type,
                    rl.line_total as amount, coalesce(r.refunded_by_name, '') as cashier, r.notes as reason
             from sale_return_lines rl
             join sale_returns r on r.id = rl.sale_return_id
             left join sales s on s.id = r.sale_id
             join product_skus s2 on s2.id = rl.product_sku_id
             join products p on p.id = s2.product_id
             where r.tenant_id = $1 and r.status = 'COMPLETED' and r.return_date >= $2 and r.return_date <= $3
               and r.refunded_by is not null
               and ($4 = '' or r.refunded_by::text = $4)`,
            [w.tenantId, w.dFrom, w.dTo, w.cashierId],
          );
    const discounts =
      q.entryType === "return"
        ? []
        : await this.all(
            `select ${PK_DATE("s.posted_at")} as date, s.sale_number as bill, ${PRODUCT} as product, 'Discount' as type,
                    (l.quantity * l.unit_price - l.line_total) as amount, coalesce(s.posted_by_name, '') as cashier,
                    (round(l.discount_percent::numeric, 2)::text || '% off') as reason
             from sale_lines l
             join sales s on s.id = l.sale_id
             join product_skus s2 on s2.id = l.product_sku_id
             join products p on p.id = s2.product_id
             where l.tenant_id = $1 and l.discount_percent > 0 and s.tenant_id = $1 and s.status = 'POSTED'
               and s.posted_at >= $2 and s.posted_at < $3
               and ($4 = '' or s.posted_by::text = $4)`,
            [w.tenantId, w.from, w.to, w.cashierId],
          );
    const rows = [...returns, ...discounts]
      .map((r) => ({
        date: str(r.date),
        bill: str(r.bill),
        product: str(r.product),
        type: str(r.type),
        amount: r2(num(r.amount)),
        cashier: str(r.cashier),
        reason: str(r.reason),
      }))
      .sort((a, b) => b.date.localeCompare(a.date) || a.bill.localeCompare(b.bill));
    const columns = [
      col("date", "Date"),
      col("bill", "Bill no."),
      col("product", "Product"),
      col("type", "Type"),
      col("amount", "Amount", "money"),
      col("cashier", "Cashier"),
      col("reason", "Reason"),
    ];
    return result(q, columns, rows, sumRow(columns, rows, ["amount"]));
  }

  private async tillClosing(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const rows = (
      await this.all(
        `select ts.id, coalesce(nullif(ts.till_name, ''), u.full_name) as till, u.full_name as cashier,
                ${PK_DATETIME("ts.opened_at")} as opened_local, ${PK_DATETIME("ts.closed_at")} as closed_local,
                ts.closed_at, ts.opening_total as opening,
                (select coalesce(sum(i.amount), 0) from till_cash_injections i where i.till_session_id = ts.id) as added,
                (select coalesce(sum(pay.amount), 0) from sale_payments pay join sales s on s.id = pay.sale_id
                  where s.status = 'POSTED' and pay.method = 'CASH' and s.posted_by = ts.user_id
                    and s.posted_at >= ts.opened_at and s.posted_at <= coalesce(ts.closed_at, 'infinity'::timestamptz)) as cash_sales,
                (select coalesce(sum(pay.amount), 0) from sale_payments pay join sales s on s.id = pay.sale_id
                  where s.status = 'POSTED' and pay.method = 'CARD' and s.posted_by = ts.user_id
                    and s.posted_at >= ts.opened_at and s.posted_at <= coalesce(ts.closed_at, 'infinity'::timestamptz)) as card_sales,
                (select coalesce(sum(r.refund_total), 0) from sale_returns r
                  where r.tenant_id = ts.tenant_id and r.status = 'COMPLETED' and r.refund_method = 'CASH'
                    and r.refunded_by = ts.user_id
                    and r.refunded_at >= ts.opened_at and r.refunded_at <= coalesce(ts.closed_at, 'infinity'::timestamptz)) as refunded,
                (select coalesce(sum(wd.withdrawal_total), 0) from till_withdrawals wd where wd.till_session_id = ts.id) as counted,
                (select string_agg(nullif(trim(wd.reason), ''), '; ') from till_withdrawals wd where wd.till_session_id = ts.id) as reasons
         from till_sessions ts
         left join users u on u.id = ts.user_id
         where ts.tenant_id = $1 and ts.opened_at >= $2 and ts.opened_at < $3
           and ($4 = '' or ts.user_id::text = $4)
         order by ts.opened_at`,
        [w.tenantId, w.from, w.to, w.cashierId],
      )
    ).map((r) => {
      const closed = Boolean(r.closed_at);
      const counted = r2(num(r.counted));
      return {
        till: str(r.till),
        cashier: str(r.cashier),
        opened: str(r.opened_local).slice(0, 16),
        closed: closed ? str(r.closed_local).slice(0, 16) : "Still open",
        opening: r2(num(r.opening)),
        added: r2(num(r.added)),
        cashSales: r2(num(r.cash_sales)),
        cardSales: r2(num(r.card_sales)),
        refunded: r2(num(r.refunded)),
        counted: closed ? counted : null,
        reasons: str(r.reasons),
      };
    });
    const columns = [
      col("till", "Till"),
      col("cashier", "Cashier"),
      col("opened", "Opened"),
      col("closed", "Closed"),
      col("opening", "Opening cash", "money"),
      col("added", "Cash added", "money"),
      col("cashSales", "Cash sales", "money"),
      col("cardSales", "Card sales", "money"),
      col("refunded", "Refunded amount", "money"),
      col("counted", "Counted (withdrawn)", "money"),
      col("reasons", "Withdrawal reason"),
    ];
    return result(q, columns, rows, sumRow(columns, rows, ["opening", "added", "cashSales", "cardSales", "refunded", "counted"]));
  }

  private async profit(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const sold = await this.all(
      `select l.product_sku_id as id, ${PRODUCT} as product, s2.cost_price as cost,
              sum((l.quantity + l.foc_quantity) * ${PCS}) as qty, sum(l.line_total) as amount
       from sale_lines l
       join sales s on s.id = l.sale_id
       join product_skus s2 on s2.id = l.product_sku_id
       join products p on p.id = s2.product_id
       where l.tenant_id = $1 and s.tenant_id = $1 and s.status = 'POSTED'
         and s.posted_at >= $2 and s.posted_at < $3
         and ($4 = '' or p.id::text = $4)
       group by l.product_sku_id, p.name, s2.variant_name, s2.cost_price`,
      [w.tenantId, w.from, w.to, w.productId],
    );
    const returned = await this.all(
      `select rl.product_sku_id as id,
              sum(rl.quantity * case when rl.sell_unit = 'box' then coalesce(nullif(s2.units_per_purchase_unit, 0), 1) else 1 end) as qty,
              sum(rl.line_total) as amount
       from sale_return_lines rl
       join sale_returns r on r.id = rl.sale_return_id
       join product_skus s2 on s2.id = rl.product_sku_id
       join products p on p.id = s2.product_id
       where r.tenant_id = $1 and r.status = 'COMPLETED' and r.return_date >= $2 and r.return_date <= $3
         and ($4 = '' or p.id::text = $4)
       group by rl.product_sku_id`,
      [w.tenantId, w.dFrom, w.dTo, w.productId],
    );
    const back = new Map(returned.map((r) => [str(r.id), r]));
    let missing = 0;
    const rows: ReportRow[] = sold
      .map((s) => {
        const ret = back.get(str(s.id));
        const qty = r2(num(s.qty) - num(ret?.qty));
        const amount = r2(num(s.amount) - num(ret?.amount));
        const unitCost = num(s.cost);
        if (unitCost <= 0) {
          missing += 1;
          return { product: str(s.product), qty, amount, cost: COST_MISSING, profit: null, margin: null };
        }
        const cost = r2(qty * unitCost);
        const gain = r2(amount - cost);
        return { product: str(s.product), qty, amount, cost, profit: gain, margin: amount ? r2((gain / amount) * 100) : null };
      })
      .sort((a, b) => num(b.profit) - num(a.profit));
    const columns = [
      col("product", "Product"),
      col("qty", "Qty sold (pcs)", "number"),
      col("amount", "Net sales", "money"),
      col("cost", "Cost", "money"),
      col("profit", "Profit", "money"),
      col("margin", "Profit %", "percent"),
    ];
    const withCost = rows.filter((r) => typeof r.cost === "number");
    const totals = sumRow(columns, withCost, ["qty", "amount", "cost", "profit"]);
    totals.margin = num(totals.amount) ? r2((num(totals.profit) / num(totals.amount)) * 100) : null;
    const note = missing
      ? `${missing} product(s) have no cost price ("${COST_MISSING}"). They are left out of the total. Profit uses today's cost price.`
      : "Profit uses today's cost price.";
    return result(q, columns, rows, totals, note);
  }

  private async stockValue(q: ReportQuery): Promise<ReportResult> {
    const tenantId = this.fixedTenant.tenantId;
    const productId = q.productId?.trim() ?? "";
    let missing = 0;
    const rows: ReportRow[] = (
      await this.all(
        `select ${PRODUCT} as product, s2.sku as sku, s2.cost_price as cost, ${FLOOR_QTY} as floor,
                coalesce((select sum(st.quantity_on_hand) from inventory_stock st
                          where st.product_sku_id = s2.id and st.tenant_id = s2.tenant_id), 0) as warehouse
         from product_skus s2 join products p on p.id = s2.product_id
         where ${ACTIVE_SKU}
           and ($2 = '' or p.id::text = $2)
         order by lower(${PRODUCT})`,
        [tenantId, productId],
      )
    )
      .filter((r) => num(r.warehouse) + num(r.floor) !== 0)
      .map((r) => {
        const qty = r2(num(r.warehouse) + num(r.floor));
        const cost = num(r.cost);
        if (cost <= 0) missing += 1;
        return {
          product: str(r.product),
          sku: str(r.sku),
          warehouse: r2(num(r.warehouse)),
          floor: r2(num(r.floor)),
          qty,
          cost: cost > 0 ? r2(cost) : COST_MISSING,
          value: cost > 0 ? r2(qty * cost) : null,
        };
      });
    const columns = [
      col("product", "Product"),
      col("sku", "SKU"),
      col("warehouse", "Warehouse", "number"),
      col("floor", "Shop floor", "number"),
      col("qty", "Total qty", "number"),
      col("cost", "Cost price", "money"),
      col("value", "Stock value", "money"),
    ];
    return result(
      q,
      columns,
      rows,
      sumRow(columns, rows, ["warehouse", "floor", "qty", "value"]),
      missing ? `${missing} product(s) have no cost price and are not in the total value.` : undefined,
    );
  }

  private async lowStock(q: ReportQuery): Promise<ReportResult> {
    const tenantId = this.fixedTenant.tenantId;
    const productId = q.productId?.trim() ?? "";
    const stockStatus = q.stockStatus ?? "";
    const rows = (
      await this.all(
        `select * from (
           select ${PRODUCT} as product, s2.sku as sku, s2.reorder_level as minimum, floor, warehouse, warehouse + floor as qty
           from (select s2.*, ${FLOOR_QTY} as floor,
                        coalesce((select sum(st.quantity_available) from inventory_stock st
                                  where st.product_sku_id = s2.id and st.tenant_id = s2.tenant_id), 0) as warehouse
                 from product_skus s2) s2
           join products p on p.id = s2.product_id
           where ${ACTIVE_SKU}
             and ($2 = '' or p.id::text = $2)) x
         where (qty <= 0 or qty <= minimum)
           and ($3 = '' or ($3 = 'out' and qty <= 0) or ($3 = 'low' and qty > 0 and qty <= minimum))
         order by (qty <= 0) desc, qty asc, lower(product)`,
        [tenantId, productId, stockStatus],
      )
    ).map((r) => ({
      product: str(r.product),
      sku: str(r.sku),
      warehouse: r2(num(r.warehouse)),
      floor: r2(num(r.floor)),
      qty: r2(num(r.qty)),
      minimum: r2(num(r.minimum)),
      status: num(r.qty) <= 0 ? "Out of stock" : "Low",
    }));
    const columns = [
      col("product", "Product"),
      col("sku", "SKU"),
      col("warehouse", "Warehouse", "number"),
      col("floor", "Shop floor", "number"),
      col("qty", "Total qty", "number"),
      col("minimum", "Minimum level", "number"),
      col("status", "Status"),
    ];
    return result(q, columns, rows, null);
  }

  private async stockMovement(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const sum = (types: string) =>
      `coalesce(sum(case when m.created_at >= $2 and m.created_at < $3 and m.movement_type in ${types} then m.quantity end), 0)`;
    const rows = (
      await this.all(
        `select ${PRODUCT} as product, s2.sku as sku,
                coalesce((select sum(st.quantity_on_hand) from inventory_stock st
                          where st.product_sku_id = s2.id and st.tenant_id = s2.tenant_id), 0) as on_hand,
                coalesce(sum(case when m.created_at >= $3 then
                           case when m.movement_type in ${STOCK_IN} then m.quantity else -m.quantity end end), 0) as after_net,
                coalesce(sum(case when m.created_at >= $2 and m.created_at < $3 then
                           case when m.movement_type in ${STOCK_IN} then m.quantity else -m.quantity end end), 0) as period_net,
                ${sum("('OPENING_BALANCE','PURCHASE_RECEIPT')")} as received,
                ${sum("('SALE')")} as sold,
                ${sum("('INVENTORY_OUT')")} as to_floor,
                ${sum("('INVENTORY_OUT_RETURN')")} as from_floor,
                ${sum("('SALE_RETURN')")} as customer_returns,
                ${sum("('RETURN')")} as vendor_returns,
                ${sum("('STOCK_ADJUSTMENT')")} as lost,
                coalesce(sum(case when m.created_at >= $2 and m.created_at < $3 then
                           case m.movement_type when 'TRANSFER_IN' then m.quantity when 'TRANSFER_OUT' then -m.quantity end end), 0) as other
         from product_skus s2
         join products p on p.id = s2.product_id
         left join inventory_movements m on m.product_sku_id = s2.id and m.tenant_id = s2.tenant_id
         where ${ACTIVE_SKU}
           and ($4 = '' or p.id::text = $4)
         group by s2.id, p.name, s2.variant_name, s2.sku
         order by lower(${PRODUCT})`,
        [w.tenantId, w.from, w.to, w.productId],
      )
    )
      .map((r) => {
        const closing = num(r.on_hand) - num(r.after_net);
        return {
          product: str(r.product),
          sku: str(r.sku),
          opening: r2(closing - num(r.period_net)),
          received: r2(num(r.received)),
          toFloor: r2(num(r.to_floor)),
          fromFloor: r2(num(r.from_floor)),
          sold: r2(num(r.sold)),
          customerReturns: r2(num(r.customer_returns)),
          vendorReturns: r2(num(r.vendor_returns)),
          lost: r2(num(r.lost)),
          other: r2(num(r.other)),
          closing: r2(closing),
        };
      })
      .filter((r) => r.opening !== 0 || r.closing !== 0 || r.received || r.sold || r.toFloor || r.fromFloor || r.lost);
    const keys = ["opening", "received", "toFloor", "fromFloor", "sold", "customerReturns", "vendorReturns", "lost", "other", "closing"];
    const columns = [
      col("product", "Product"),
      col("sku", "SKU"),
      col("opening", "Opening", "number"),
      col("received", "Received", "number"),
      col("toFloor", "Sent to floor", "number"),
      col("fromFloor", "Back from floor", "number"),
      col("sold", "Sold", "number"),
      col("customerReturns", "Customer returns", "number"),
      col("vendorReturns", "Vendor returns", "number"),
      col("lost", "Lost / stolen", "number"),
      col("other", "Other (transfers)", "number"),
      col("closing", "Closing", "number"),
    ];
    return result(q, columns, rows, sumRow(columns, rows, keys));
  }

  private async slowMoving(q: ReportQuery): Promise<ReportResult> {
    const days = q.days ?? 30;
    const today = businessDateIso();
    const tenantId = this.fixedTenant.tenantId;
    const rows = (
      await this.all(
        `select * from (
           select ${PRODUCT} as product, s2.sku as sku,
                  ${FLOOR_QTY} + coalesce((select sum(st.quantity_on_hand) from inventory_stock st
                            where st.product_sku_id = s2.id and st.tenant_id = s2.tenant_id), 0) as qty,
                  (select max(${PK_DATE("s.posted_at")}) from sale_lines l join sales s on s.id = l.sale_id
                    where l.product_sku_id = s2.id and s.status = 'POSTED') as last_sale
           from product_skus s2 join products p on p.id = s2.product_id
           where ${ACTIVE_SKU}) x
         where qty > 0 and (last_sale is null or last_sale <= ($2::date - ($3::text || ' days')::interval)::date)
         order by last_sale is not null, last_sale, lower(product)`,
        [tenantId, today, days],
      )
    ).map((r) => {
      const last = str(r.last_sale);
      return {
        product: str(r.product),
        sku: str(r.sku),
        qty: r2(num(r.qty)),
        lastSale: last || "Never sold",
        daysSince: last ? Math.round((Date.parse(today) - Date.parse(last)) / 86_400_000) : null,
      };
    });
    const columns = [
      col("product", "Product"),
      col("sku", "SKU"),
      col("qty", "Qty in stock", "number"),
      col("lastSale", "Last sale date"),
      col("daysSince", "Days without sale", "number"),
    ];
    return result(q, columns, rows, null, `Products in stock with no sale in the last ${days} days.`);
  }

  private async lossStolen(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const lossReason = q.lossReason ?? "";
    const rows = (
      await this.all(
        `select ${PK_DATE("a.created_at")} as date, ${PRODUCT} as product, w.name as warehouse, a.location,
                a.quantity as qty, a.reason, s2.cost_price as cost,
                coalesce(u.full_name, '') as recorded_by
         from inventory_adjustments a
         join product_skus s2 on s2.id = a.product_sku_id
         join products p on p.id = s2.product_id
         left join warehouses w on w.id = a.warehouse_id
         left join users u on u.id = a.created_by_user_id
         where a.tenant_id = $1 and a.created_at >= $2 and a.created_at < $3
           and ($4 = '' or p.id::text = $4)
           and ($5 = '' or ($5 = 'lost' and a.reason = 'LOST') or ($5 = 'stolen' and a.reason = 'STOLEN'))
         order by a.created_at desc`,
        [w.tenantId, w.from, w.to, w.productId, lossReason],
      )
    ).map((r) => {
      const cost = num(r.cost);
      const qty = r2(num(r.qty));
      return {
        date: str(r.date),
        product: str(r.product),
        where: [str(r.warehouse), str(r.location) === "FLOOR" ? "floor" : str(r.location).toLowerCase()].filter(Boolean).join(" · "),
        qty,
        reason: str(r.reason) === "STOLEN" ? "Stolen" : "Loss",
        cost: cost > 0 ? r2(qty * cost) : COST_MISSING,
        recordedBy: str(r.recorded_by) || "—",
      };
    });
    const columns = [
      col("date", "Date"),
      col("product", "Product"),
      col("where", "Where"),
      col("qty", "Quantity", "number"),
      col("reason", "Loss or Stolen"),
      col("cost", "Cost of loss", "money"),
      col("recordedBy", "Recorded by"),
    ];
    return result(q, columns, rows, sumRow(columns, rows, ["qty", "cost"]));
  }

  private async purchasesByVendor(q: ReportQuery): Promise<ReportResult> {
    const w = this.window(q);
    const rows = (
      await this.all(
        `select coalesce(v.name, 'Unknown vendor') as vendor, ${PRODUCT} as product,
                sum(gi.received_quantity) as qty,
                case when sum(gi.received_quantity) > 0 then sum(gi.line_total) / sum(gi.received_quantity) else 0 end as cost,
                sum(gi.line_total) as total
         from goods_receipt_items gi
         join goods_receipts g on g.id = gi.goods_receipt_id
         left join vendors v on v.id = g.vendor_id
         join product_skus s2 on s2.id = gi.product_sku_id
         join products p on p.id = s2.product_id
         where gi.tenant_id = $1 and g.status = 'POSTED' and g.received_at >= $2 and g.received_at < $3
           and ($4 = '' or g.vendor_id::text = $4)
           and ($5 = '' or p.id::text = $5)
         group by coalesce(v.name, 'Unknown vendor'), gi.product_sku_id, p.name, s2.variant_name
         order by lower(coalesce(v.name, 'Unknown vendor')), lower(${PRODUCT})`,
        [w.tenantId, w.from, w.to, w.vendorId, w.productId],
      )
    ).map((r) => ({
      vendor: str(r.vendor),
      product: str(r.product),
      qty: r2(num(r.qty)),
      cost: r2(num(r.cost)),
      total: r2(num(r.total)),
    }));
    const columns = [
      col("vendor", "Vendor"),
      col("product", "Product"),
      col("qty", "Qty bought", "number"),
      col("cost", "Avg unit cost", "money"),
      col("total", "Total", "money"),
    ];
    return result(q, columns, rows, sumRow(columns, rows, ["qty", "total"]));
  }
}
