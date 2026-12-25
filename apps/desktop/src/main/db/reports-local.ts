import {
  COST_MISSING,
  DEMO_STORE_TENANT_ID,
  REPORT_DEFS,
  businessDateIso,
  businessDayStartUtc,
  type ReportColumn,
  type ReportQuery,
  type ReportResult,
  type ReportRow,
} from "@blackbox/shared";
import { getLocalDb } from "./index";

/**
 * Store reports from the local SQLite copy (same data the POS screens use).
 * Rules (reports doc §4): only POSTED bills count (drafts / held / void never do), net = sales − discounts − returns,
 * no cost price → "Cost missing" and the row is left out of profit totals.
 * ponytail: profit uses today's SKU cost price (sale lines keep no cost); add a cost snapshot on sale_lines when exact history matters.
 */

type Row = Record<string, unknown>;
type Params = Record<string, string | number>;

const T = DEMO_STORE_TENANT_ID;

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));
const str = (v: unknown) => (v == null ? "" : String(v));

function all(sql: string, params: Params = {}): Row[] {
  return getLocalDb().prepare(sql).all({ t: T, ...params }) as Row[];
}

/** Business-day range → UTC instants [from, to) for posted_at / created_at / received_at. */
function window(q: ReportQuery): Params {
  const next = new Date(`${q.dateTo}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return {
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

export const UNCATEGORIZED_CATEGORY_ID = "__none__";

export type SalesReportFilterOption = { id: string; name: string };

export type SalesReportFilters = {
  products: SalesReportFilterOption[];
  cashiers: SalesReportFilterOption[];
};

/** Product and cashier dropdowns for the sales reports. Categories use listCategoriesLocal. */
export function listSalesReportFiltersLocal(): SalesReportFilters {
  const products = all(
    `select id, name from products
     where tenant_id = @t and deleted_at is null and status = 'active'
     order by name collate nocase`,
  ).map((r) => ({ id: str(r.id), name: str(r.name) }));

  const cashierRows = all(
    `select posted_by as id, posted_by_name as name
     from sales
     where tenant_id = @t and status = 'POSTED' and posted_by is not null and trim(posted_by) != ''
     union all
     select refunded_by as id, refunded_by_name as name
     from sale_returns
     where tenant_id = @t and status = 'COMPLETED'
       and refunded_by is not null and trim(refunded_by) != ''`,
  );
  const cashiers = new Map<string, string>();
  for (const row of cashierRows) {
    const id = str(row.id);
    const name = str(row.name).trim();
    const prev = cashiers.get(id);
    if (!prev || prev === "Unknown") cashiers.set(id, name || "Unknown");
  }
  return {
    products,
    cashiers: [...cashiers.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
  };
}

/** Pieces for a sale line (box lines carry box quantity). */
const PCS = `(case when l.sell_unit = 'box' then coalesce(nullif(s2.units_per_purchase_unit, 0), 1) else 1 end)`;
const PRODUCT = `trim(p.name || case when coalesce(s2.variant_name, '') != '' then ' ' || s2.variant_name else '' end)`;
const POSTED_IN_RANGE = `s.tenant_id = @t and s.status = 'POSTED' and s.posted_at >= @from and s.posted_at < @to`;
const RETURNS_IN_RANGE = `r.tenant_id = @t and r.status = 'COMPLETED' and r.return_date >= @dFrom and r.return_date <= @dTo`;

function col(key: string, label: string, type: ReportColumn["type"] = "text"): ReportColumn {
  return { key, label, type };
}

/** Total row: sums the money/number columns listed; first column says "Total". */
function sumRow(columns: ReportColumn[], rows: ReportRow[], keys: string[]): ReportRow {
  const total: ReportRow = { [columns[0]!.key]: "Total" };
  for (const key of keys) {
    total[key] = r2(rows.reduce((acc, row) => acc + (typeof row[key] === "number" ? (row[key] as number) : 0), 0));
  }
  return total;
}

function result(
  q: ReportQuery,
  columns: ReportColumn[],
  rows: ReportRow[],
  totals: ReportRow | null,
  note?: string,
): ReportResult {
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

/* ---------------- Sales ---------------- */

function salesSummary(q: ReportQuery): ReportResult {
  const w = window(q);
  const sales = all(
    `with sl as (
       select sale_id, sum(quantity * unit_price) as gross, sum(line_total) as net
       from sale_lines where tenant_id = @t group by sale_id)
     select date(s.posted_at, '+5 hours') as day, count(*) as bills,
            coalesce(sum(sl.gross), 0) as gross, coalesce(sum(sl.gross - sl.net), 0) as discounts
     from sales s left join sl on sl.sale_id = s.id
     where ${POSTED_IN_RANGE}
     group by day`,
    w,
  );
  const returns = all(
    `select r.return_date as day, sum(r.refund_total) as returns
     from sale_returns r where ${RETURNS_IN_RANGE} group by day`,
    w,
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

function salesByProduct(q: ReportQuery): ReportResult {
  const rows = all(
    `select ${PRODUCT} as product, s2.sku as sku,
            sum(l.quantity * ${PCS}) as qty, sum(l.line_total) as amount
     from sale_lines l
     join sales s on s.id = l.sale_id
     join product_skus s2 on s2.id = l.product_sku_id
     join products p on p.id = s2.product_id
     where l.tenant_id = @t and ${POSTED_IN_RANGE}
       and (@productId = '' or p.id = @productId)
     group by l.product_sku_id
     order by amount ${q.sort === "low" ? "asc" : "desc"}, product collate nocase`,
    window(q),
  ).map((r) => ({ product: str(r.product), sku: str(r.sku), qty: r2(num(r.qty)), amount: r2(num(r.amount)) }));
  const columns = [col("product", "Product"), col("sku", "SKU"), col("qty", "Qty sold (pcs)", "number"), col("amount", "Sales amount", "money")];
  return result(q, columns, rows, sumRow(columns, rows, ["qty", "amount"]));
}

function salesByCategory(q: ReportQuery): ReportResult {
  const rows = all(
    `select coalesce(c.name, 'No category') as category,
            sum(l.quantity * ${PCS}) as qty, sum(l.line_total) as amount
     from sale_lines l
     join sales s on s.id = l.sale_id
     join product_skus s2 on s2.id = l.product_sku_id
     join products p on p.id = s2.product_id
     left join categories c on c.id = p.category_id
     where l.tenant_id = @t and ${POSTED_IN_RANGE}
       and (
         @categoryId = ''
         or (@categoryId = '${UNCATEGORIZED_CATEGORY_ID}' and coalesce(p.category_id, '') = '')
         or p.category_id = @categoryId
       )
     group by category order by amount desc`,
    window(q),
  ).map((r) => ({ category: str(r.category), qty: r2(num(r.qty)), amount: r2(num(r.amount)) }));
  const columns = [col("category", "Category"), col("qty", "Qty sold (pcs)", "number"), col("amount", "Sales amount", "money")];
  return result(q, columns, rows, sumRow(columns, rows, ["qty", "amount"]));
}

function salesByCashier(q: ReportQuery): ReportResult {
  const w = window(q);
  const sales = all(
    `with sl as (
       select sale_id, sum(quantity * unit_price) as gross, sum(line_total) as net,
              sum(quantity_corrected) as corrected
       from sale_lines where tenant_id = @t group by sale_id)
     select coalesce(nullif(trim(s.posted_by_name), ''), 'Unknown') as cashier, count(*) as bills,
            coalesce(sum(sl.net), 0) as sales, coalesce(sum(sl.gross - sl.net), 0) as discounts,
            coalesce(sum(sl.corrected), 0) as corrected
     from sales s left join sl on sl.sale_id = s.id
     where ${POSTED_IN_RANGE}
       and (@cashierId = '' or s.posted_by = @cashierId)
     group by cashier`,
    w,
  );
  const returns = all(
    `select coalesce(nullif(trim(r.refunded_by_name), ''), 'Unknown') as cashier,
            sum(r.refund_total) as returns
     from sale_returns r
     where ${RETURNS_IN_RANGE}
       and r.refunded_by is not null and trim(r.refunded_by) != ''
       and (@cashierId = '' or r.refunded_by = @cashierId)
     group by cashier`,
    w,
  );
  const map = new Map<string, ReportRow>();
  const ensure = (name: string) =>
    map.get(name) ?? map.set(name, { cashier: name, bills: 0, sales: 0, discounts: 0, returns: 0, corrected: 0 }).get(name)!;
  for (const s of sales) {
    Object.assign(ensure(str(s.cashier)), {
      bills: num(s.bills),
      sales: r2(num(s.sales)),
      discounts: r2(num(s.discounts)),
      corrected: num(s.corrected),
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

function salesByPayment(q: ReportQuery): ReportResult {
  const label: Record<string, string> = { CASH: "Cash", CARD: "Card", CREDIT: "Credit / wallet" };
  const rows = all(
    `select pay.method as method, count(distinct s.id) as bills, sum(pay.amount) as amount
     from sale_payments pay join sales s on s.id = pay.sale_id
     where pay.tenant_id = @t and ${POSTED_IN_RANGE}
     group by pay.method order by amount desc`,
    window(q),
  ).map((r) => ({ method: label[str(r.method)] ?? str(r.method), bills: num(r.bills), amount: r2(num(r.amount)) }));
  const columns = [col("method", "Payment method"), col("bills", "Bills", "number"), col("amount", "Amount", "money")];
  return result(q, columns, rows, sumRow(columns, rows, ["amount"]));
}

function salesByTime(q: ReportQuery): ReportResult {
  const byHour = q.groupBy !== "day";
  const bucket = byHour ? `strftime('%H', s.posted_at, '+5 hours')` : `date(s.posted_at, '+5 hours')`;
  const rows = all(
    `with sl as (select sale_id, sum(line_total) as net from sale_lines where tenant_id = @t group by sale_id)
     select ${bucket} as slot, count(*) as bills, coalesce(sum(sl.net), 0) as sales
     from sales s left join sl on sl.sale_id = s.id
     where ${POSTED_IN_RANGE}
     group by slot order by slot`,
    window(q),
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

function returnsDiscounts(q: ReportQuery): ReportResult {
  const w = window(q);
  const returns =
    q.entryType === "discount"
      ? []
      : all(
          `select r.return_date as date, s.sale_number as bill, ${PRODUCT} as product, 'Return' as type,
            rl.line_total as amount, coalesce(r.refunded_by_name, '') as cashier, r.notes as reason
     from sale_return_lines rl
     join sale_returns r on r.id = rl.sale_return_id
     left join sales s on s.id = r.sale_id
     join product_skus s2 on s2.id = rl.product_sku_id
     join products p on p.id = s2.product_id
     where ${RETURNS_IN_RANGE}
       and r.refunded_by is not null and trim(r.refunded_by) != ''
       and (@cashierId = '' or r.refunded_by = @cashierId)`,
          w,
        );
  const discounts =
    q.entryType === "return"
      ? []
      : all(
          `select date(s.posted_at, '+5 hours') as date, s.sale_number as bill, ${PRODUCT} as product, 'Discount' as type,
            (l.quantity * l.unit_price - l.line_total) as amount, coalesce(s.posted_by_name, '') as cashier,
            (round(l.discount_percent, 2) || '% off') as reason
     from sale_lines l
     join sales s on s.id = l.sale_id
     join product_skus s2 on s2.id = l.product_sku_id
     join products p on p.id = s2.product_id
     where l.tenant_id = @t and l.discount_percent > 0 and ${POSTED_IN_RANGE}
       and (@cashierId = '' or s.posted_by = @cashierId)`,
          w,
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

function tillClosing(q: ReportQuery): ReportResult {
  const rows = all(
    `select ts.id, coalesce(nullif(ts.till_name, ''), ts.user_name) as till, ts.user_name as cashier,
            datetime(ts.opened_at, '+5 hours') as opened_local, datetime(ts.closed_at, '+5 hours') as closed_local,
            ts.closed_at, ts.opening_total as opening,
            (select coalesce(sum(i.amount), 0) from till_cash_injections i where i.till_session_id = ts.id) as added,
            (select coalesce(sum(pay.amount), 0) from sale_payments pay join sales s on s.id = pay.sale_id
              where s.status = 'POSTED' and pay.method = 'CASH' and s.posted_by = ts.user_id
                and s.posted_at >= ts.opened_at and s.posted_at <= coalesce(ts.closed_at, '9999')) as cash_sales,
            (select coalesce(sum(pay.amount), 0) from sale_payments pay join sales s on s.id = pay.sale_id
              where s.status = 'POSTED' and pay.method = 'CARD' and s.posted_by = ts.user_id
                and s.posted_at >= ts.opened_at and s.posted_at <= coalesce(ts.closed_at, '9999')) as card_sales,
            (select coalesce(sum(r.refund_total), 0) from sale_returns r
              where r.tenant_id = ts.tenant_id and r.status = 'COMPLETED' and r.refund_method = 'CASH'
                and r.refunded_by = ts.user_id
                and r.refunded_at >= ts.opened_at and r.refunded_at <= coalesce(ts.closed_at, '9999')) as refunded,
            (select coalesce(sum(wd.withdrawal_total), 0) from till_withdrawals wd where wd.till_session_id = ts.id) as counted,
            (select group_concat(nullif(trim(wd.reason), ''), '; ') from till_withdrawals wd where wd.till_session_id = ts.id) as reasons
     from till_sessions ts
     where ts.tenant_id = @t and ts.opened_at >= @from and ts.opened_at < @to
       and (@cashierId = '' or ts.user_id = @cashierId)
     order by ts.opened_at`,
    window(q),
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

/* ---------------- Money ---------------- */

function profit(q: ReportQuery): ReportResult {
  const w = window(q);
  const sold = all(
    `select l.product_sku_id as id, ${PRODUCT} as product, s2.cost_price as cost,
            sum((l.quantity + l.foc_quantity) * ${PCS}) as qty, sum(l.line_total) as amount
     from sale_lines l
     join sales s on s.id = l.sale_id
     join product_skus s2 on s2.id = l.product_sku_id
     join products p on p.id = s2.product_id
     where l.tenant_id = @t and ${POSTED_IN_RANGE}
       and (@productId = '' or p.id = @productId)
     group by l.product_sku_id`,
    w,
  );
  const returned = all(
    `select rl.product_sku_id as id,
            sum(rl.quantity * case when rl.sell_unit = 'box' then coalesce(nullif(s2.units_per_purchase_unit, 0), 1) else 1 end) as qty,
            sum(rl.line_total) as amount
     from sale_return_lines rl
     join sale_returns r on r.id = rl.sale_return_id
     join product_skus s2 on s2.id = rl.product_sku_id
     join products p on p.id = s2.product_id
     where ${RETURNS_IN_RANGE}
       and (@productId = '' or p.id = @productId)
     group by rl.product_sku_id`,
    w,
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
  // Totals only over rows that have a cost, so a missing cost never inflates profit.
  const withCost = rows.filter((r) => typeof r.cost === "number");
  const totals = sumRow(columns, withCost, ["qty", "amount", "cost", "profit"]);
  totals.margin = num(totals.amount) ? r2((num(totals.profit) / num(totals.amount)) * 100) : null;
  const note = missing
    ? `${missing} product(s) have no cost price ("${COST_MISSING}"). They are left out of the total. Profit uses today's cost price.`
    : "Profit uses today's cost price.";
  return result(q, columns, rows, totals, note);
}

/* ---------------- Stock ---------------- */

/** Shop-floor (POS) stock sent out of the warehouse with Inventory Out. */
const FLOOR_QTY = `coalesce((select sum(fi.quantity) from inventory_out_items fi
                    where fi.product_sku_id = s2.id and fi.tenant_id = s2.tenant_id), 0)`;

const ACTIVE_SKU = `s2.tenant_id = @t and s2.status = 'active' and s2.deleted_at is null and p.deleted_at is null and s2.track_inventory = 1`;

function stockValue(q: ReportQuery): ReportResult {
  let missing = 0;
  const rows: ReportRow[] = all(
    `select ${PRODUCT} as product, s2.sku as sku, s2.cost_price as cost, ${FLOOR_QTY} as floor,
            coalesce((select sum(st.quantity_on_hand) from inventory_stock st
                      where st.product_sku_id = s2.id and st.tenant_id = s2.tenant_id), 0) as warehouse
     from product_skus s2 join products p on p.id = s2.product_id
     where ${ACTIVE_SKU}
       and (@productId = '' or p.id = @productId)
     order by product collate nocase`,
    { productId: q.productId?.trim() ?? "" },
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

function lowStock(q: ReportQuery): ReportResult {
  const rows = all(
    `select * from (
       select ${PRODUCT} as product, s2.sku as sku, s2.reorder_level as minimum, floor, warehouse, warehouse + floor as qty
       from (select s2.*, ${FLOOR_QTY} as floor,
                    coalesce((select sum(st.quantity_available) from inventory_stock st
                              where st.product_sku_id = s2.id and st.tenant_id = s2.tenant_id), 0) as warehouse
             from product_skus s2) s2
       join products p on p.id = s2.product_id
       where ${ACTIVE_SKU}
         and (@productId = '' or p.id = @productId))
     where (qty <= 0 or qty <= minimum)
       and (@stockStatus = '' or (@stockStatus = 'out' and qty <= 0) or (@stockStatus = 'low' and qty > 0 and qty <= minimum))
     order by (qty <= 0) desc, qty asc, product collate nocase`,
    { productId: q.productId?.trim() ?? "", stockStatus: q.stockStatus ?? "" },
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

/** Movement types that add to warehouse stock; every other type takes away. Quantities are stored unsigned. */
const STOCK_IN = `('OPENING_BALANCE','PURCHASE_RECEIPT','TRANSFER_IN','SALE_RETURN','INVENTORY_OUT_RETURN')`;

function stockMovement(q: ReportQuery): ReportResult {
  const sum = (types: string) =>
    `coalesce(sum(case when m.created_at >= @from and m.created_at < @to and m.movement_type in ${types} then m.quantity end), 0)`;
  const rows = all(
    `select ${PRODUCT} as product, s2.sku as sku,
            coalesce((select sum(st.quantity_on_hand) from inventory_stock st
                      where st.product_sku_id = s2.id and st.tenant_id = s2.tenant_id), 0) as on_hand,
            coalesce(sum(case when m.created_at >= @to then
                       case when m.movement_type in ${STOCK_IN} then m.quantity else -m.quantity end end), 0) as after_net,
            coalesce(sum(case when m.created_at >= @from and m.created_at < @to then
                       case when m.movement_type in ${STOCK_IN} then m.quantity else -m.quantity end end), 0) as period_net,
            ${sum("('OPENING_BALANCE','PURCHASE_RECEIPT')")} as received,
            ${sum("('SALE')")} as sold,
            ${sum("('INVENTORY_OUT')")} as to_floor,
            ${sum("('INVENTORY_OUT_RETURN')")} as from_floor,
            ${sum("('SALE_RETURN')")} as customer_returns,
            ${sum("('RETURN')")} as vendor_returns,
            ${sum("('STOCK_ADJUSTMENT')")} as lost,
            coalesce(sum(case when m.created_at >= @from and m.created_at < @to then
                       case m.movement_type when 'TRANSFER_IN' then m.quantity when 'TRANSFER_OUT' then -m.quantity end end), 0) as other
     from product_skus s2
     join products p on p.id = s2.product_id
     left join inventory_movements m on m.product_sku_id = s2.id and m.tenant_id = s2.tenant_id
     where ${ACTIVE_SKU}
       and (@productId = '' or p.id = @productId)
     group by s2.id
     order by product collate nocase`,
    window(q),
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

function slowMoving(q: ReportQuery): ReportResult {
  const days = q.days ?? 30;
  const today = businessDateIso();
  const rows = all(
    `select * from (
       select ${PRODUCT} as product, s2.sku as sku,
              ${FLOOR_QTY} + coalesce((select sum(st.quantity_on_hand) from inventory_stock st
                        where st.product_sku_id = s2.id and st.tenant_id = s2.tenant_id), 0) as qty,
              (select max(date(s.posted_at, '+5 hours')) from sale_lines l join sales s on s.id = l.sale_id
                where l.product_sku_id = s2.id and s.status = 'POSTED') as last_sale
       from product_skus s2 join products p on p.id = s2.product_id
       where ${ACTIVE_SKU})
     where qty > 0 and (last_sale is null or last_sale <= date(@today, '-' || @days || ' days'))
     order by last_sale is not null, last_sale, product collate nocase`,
    { today, days },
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

function lossStolen(q: ReportQuery): ReportResult {
  const rows = all(
    `select date(a.created_at, '+5 hours') as date, ${PRODUCT} as product, w.name as warehouse, a.location,
            a.quantity as qty, a.reason, s2.cost_price as cost,
            coalesce((select l.actor_name from activity_logs l where l.actor_user_id = a.created_by_user_id limit 1),
                     (select ts.user_name from till_sessions ts where ts.user_id = a.created_by_user_id limit 1), '') as recorded_by
     from inventory_adjustments a
     join product_skus s2 on s2.id = a.product_sku_id
     join products p on p.id = s2.product_id
     left join warehouses w on w.id = a.warehouse_id
     where a.tenant_id = @t and a.created_at >= @from and a.created_at < @to
       and (@productId = '' or p.id = @productId)
       and (@lossReason = '' or (@lossReason = 'lost' and a.reason = 'LOST') or (@lossReason = 'stolen' and a.reason = 'STOLEN'))
     order by a.created_at desc`,
    { ...window(q), lossReason: q.lossReason ?? "" },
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

function purchasesByVendor(q: ReportQuery): ReportResult {
  const rows = all(
    `select coalesce(v.name, 'Unknown vendor') as vendor, ${PRODUCT} as product,
            sum(gi.received_quantity) as qty,
            case when sum(gi.received_quantity) > 0 then sum(gi.line_total) / sum(gi.received_quantity) else 0 end as cost,
            sum(gi.line_total) as total
     from goods_receipt_items gi
     join goods_receipts g on g.id = gi.goods_receipt_id
     left join vendors v on v.id = g.vendor_id
     join product_skus s2 on s2.id = gi.product_sku_id
     join products p on p.id = s2.product_id
     where gi.tenant_id = @t and g.status = 'POSTED' and g.received_at >= @from and g.received_at < @to
       and (@vendorId = '' or g.vendor_id = @vendorId)
       and (@productId = '' or p.id = @productId)
     group by vendor, gi.product_sku_id
     order by vendor collate nocase, product collate nocase`,
    window(q),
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

const BUILDERS: Record<ReportQuery["kind"], (q: ReportQuery) => ReportResult> = {
  "sales-summary": salesSummary,
  "sales-by-product": salesByProduct,
  "sales-by-category": salesByCategory,
  "sales-by-cashier": salesByCashier,
  "sales-by-payment": salesByPayment,
  "sales-by-time": salesByTime,
  "returns-discounts": returnsDiscounts,
  "till-closing": tillClosing,
  profit,
  "stock-value": stockValue,
  "low-stock": lowStock,
  "stock-movement": stockMovement,
  "slow-moving": slowMoving,
  "loss-stolen": lossStolen,
  "purchases-by-vendor": purchasesByVendor,
};

export function runReportLocal(q: ReportQuery): ReportResult {
  const build = BUILDERS[q.kind];
  if (!build) throw new Error(`Unknown report: ${String(q.kind)}`);
  const today = businessDateIso();
  return build({ ...q, dateFrom: q.dateFrom || today, dateTo: q.dateTo || today });
}
