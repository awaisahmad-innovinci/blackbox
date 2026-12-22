import type {
  Brand,
  CashierDashboardSummary,
  Category,
  DashboardSummary,
  EntityStatus,
  ManagerDashboardSummary,
  ManagerStockOverviewQuery,
  PaginatedManagerStockOverview,
  PaginatedProducts,
  PaginatedPurchaseOrders,
  PaginatedVendors,
  GoodsReceiptListItem,
  GoodsReceiptListQuery,
  GoodsReceiptStatus,
  PaginatedGoodsReceipts,
  ProductListItem,
  ProductListQuery,
  ProductType,
  PurchaseOrderListItem,
  PurchaseOrderListQuery,
  PurchaseOrderStatus,
  VendorGroup,
  VendorListItem,
  UnitListItem,
  VendorListQuery,
  VendorReturnListItem,
  VendorReturnListQuery,
  VendorReturnStatus,
  PaginatedVendorReturns,
  InventoryOutListQuery,
  PaginatedInventoryOuts,
  InventoryOutReturnListQuery,
  PaginatedInventoryOutReturns,
  InventoryOutReturnStatus,
  PaginatedSales,
  PaginatedSaleRegister,
  PaginatedSaleReturns,
  SaleListQuery,
  SaleRegisterKind,
  SaleRegisterQuery,
  SaleReturnListItem,
  SaleReturnListQuery,
  SaleStatus,
  WarehouseListItem,
} from "@blackbox/shared";
import type { EntityStatusFilter } from "@blackbox/shared";
import {
  asFbrInvoiceStatus,
  businessDayEndUtc,
  escapeLike,
  businessDayStartUtc,
  businessPeriodBounds,
} from "@blackbox/shared";
import { DEMO_STORE_TENANT_ID } from "./current-tenant";
import { getLocalDb } from "./index";
import { countHeldBillsForCashierLocal } from "./sales-local";
import {
  getOwnerCashBalanceLocal,
  listDrawerBalancesLocal,
  listDrawerSubmissionsTodayLocal,
} from "./cash-flow-local";
import { getInventoryOutBalanceQtyLocal } from "./inventory-out-balance-local";

/** Expects a named `@status` param: active, inactive, all (or empty), or deleted. */
function statusFilterSql(alias = ""): string {
  const col = alias ? `${alias}.` : "";
  return `(case when @status = 'deleted' then ${col}deleted_at is not null
    else ${col}deleted_at is null and (@status in ('all', '') or ${col}status = @status) end)`;
}

function pageParams(page?: number, pageSize?: number) {
  const p = page ?? 1;
  const ps = Math.min(pageSize ?? 25, 100);
  return { page: p, pageSize: ps, offset: (p - 1) * ps };
}

export function listBrandsLocal(status?: EntityStatusFilter): Brand[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select id, name, description, status, deleted_at as deletedAt
       from brands
       where tenant_id = @tenantId
         and ${statusFilterSql()}
       order by name collate nocase`,
    )
    .all({ tenantId: DEMO_STORE_TENANT_ID, status: status ?? "active" }) as Brand[];
  return rows;
}

export function getBrandLocal(id: string): Brand | null {
  const db = getLocalDb();
  return (
    (db
      .prepare(
        `select id, name, description, status, deleted_at as deletedAt
         from brands where id = ? and tenant_id = ?`,
      )
      .get(id, DEMO_STORE_TENANT_ID) as Brand | undefined) ?? null
  );
}

export function listCategoriesLocal(
  status?: EntityStatusFilter,
): Category[] {
  const db = getLocalDb();
  return db
    .prepare(
      `select id, name, description, status, deleted_at as deletedAt
       from categories
       where tenant_id = @tenantId
         and ${statusFilterSql()}
       order by name collate nocase`,
    )
    .all({ tenantId: DEMO_STORE_TENANT_ID, status: status ?? "active" }) as Category[];
}

export function getCategoryLocal(id: string): Category | null {
  const db = getLocalDb();
  return (
    (db
      .prepare(
        `select id, name, description, status, deleted_at as deletedAt
         from categories where id = ? and tenant_id = ?`,
      )
      .get(id, DEMO_STORE_TENANT_ID) as Category | undefined) ?? null
  );
}

export function listVendorGroupsLocal(
  status?: EntityStatusFilter,
): VendorGroup[] {
  const db = getLocalDb();
  return db
    .prepare(
      `select id, name, description, status, deleted_at as deletedAt
       from vendor_groups
       where tenant_id = @tenantId
         and ${statusFilterSql()}
       order by name collate nocase`,
    )
    .all({ tenantId: DEMO_STORE_TENANT_ID, status: status ?? "active" }) as VendorGroup[];
}

export function getVendorGroupLocal(id: string): VendorGroup | null {
  const db = getLocalDb();
  return (
    (db
      .prepare(
        `select id, name, description, status, deleted_at as deletedAt
         from vendor_groups where id = ? and tenant_id = ?`,
      )
      .get(id, DEMO_STORE_TENANT_ID) as VendorGroup | undefined) ?? null
  );
}

export function listWarehousesLocal(
  status?: EntityStatusFilter,
): WarehouseListItem[] {
  const db = getLocalDb();
  return db
    .prepare(
      `select id, name, code, location, status, deleted_at as deletedAt
       from warehouses
       where tenant_id = @tenantId
         and ${statusFilterSql()}
       order by (
         select count(*) from inventory_out_items i
         where i.warehouse_id = warehouses.id and i.quantity > 0
       ) desc, name collate nocase`,
    )
    .all({ tenantId: DEMO_STORE_TENANT_ID, status: status ?? "all" }) as WarehouseListItem[];
}

export function getWarehouseLocal(id: string): WarehouseListItem | null {
  const db = getLocalDb();
  return (
    (db
      .prepare(
        `select id, name, code, location, status, deleted_at as deletedAt
         from warehouses
         where id = ? and tenant_id = ?`,
      )
      .get(id, DEMO_STORE_TENANT_ID) as WarehouseListItem | undefined) ?? null
  );
}

export function listUnitsLocal(): UnitListItem[] {
  const db = getLocalDb();
  return db
    .prepare(
      `select id, name, abbreviation, type, status
       from units
       where tenant_id = ?
         and status = 'active'
       order by name collate nocase`,
    )
    .all(DEMO_STORE_TENANT_ID) as UnitListItem[];
}

export function listProductsLocal(
  query: ProductListQuery = {},
): PaginatedProducts {
  const db = getLocalDb();
  const { page, pageSize, offset } = pageParams(query.page, query.pageSize);
  const search = escapeLike(query.search?.trim().toLowerCase() ?? "");
  const status = query.status ?? "";
  const brandId = query.brandId ?? "";
  const categoryId = query.categoryId ?? "";

  const where = `
    p.tenant_id = @tenantId
    and ${statusFilterSql("p")}
    and (@brandId = '' or p.brand_id = @brandId)
    and (@categoryId = '' or p.category_id = @categoryId)
    and (
      @search = ''
      or lower(p.name) like '%' || @search || '%' escape '\\'
      or lower(coalesce(p.product_code, '')) like '%' || @search || '%' escape '\\'
      or exists (
        select 1 from product_skus s
        where s.product_id = p.id and s.tenant_id = p.tenant_id
          and (
            lower(s.sku) like '%' || @search || '%' escape '\\'
            or lower(coalesce(s.barcode, '')) like '%' || @search || '%' escape '\\'
            or lower(s.variant_name) like '%' || @search || '%' escape '\\'
            or exists (
              select 1 from product_sku_barcodes b
              where b.product_sku_id = s.id
                and b.tenant_id = s.tenant_id
                and b.status = 'active'
                and lower(b.barcode) like '%' || @search || '%' escape '\\'
            )
          )
      )
      or exists (
        select 1 from brands b
        where b.id = p.brand_id and lower(b.name) like '%' || @search || '%' escape '\\'
      )
      or exists (
        select 1 from categories c
        where c.id = p.category_id and lower(c.name) like '%' || @search || '%' escape '\\'
      )
    )
  `;

  const params = {
    tenantId: DEMO_STORE_TENANT_ID,
    status,
    brandId,
    categoryId,
    search,
    limit: pageSize,
    offset,
  };

  const total = (
    db
      .prepare(`select count(*) as cnt from products p where ${where}`)
      .get(params) as { cnt: number }
  ).cnt;

  const rows = db
    .prepare(
      `select
         p.id,
         p.name,
         coalesce(p.product_code, '') as productCode,
         p.brand_id as brandId,
         b.name as brandName,
         p.category_id as categoryId,
         c.name as categoryName,
         p.product_type as productType,
         p.status,
         p.deleted_at as deletedAt,
         (
           select count(*) from product_skus s
           where s.product_id = p.id and s.tenant_id = p.tenant_id
             and (s.deleted_at is null or s.deleted_at = p.deleted_at)
         ) as skuCount,
         coalesce((
           select sum(st.quantity_available)
           from inventory_stock st
           inner join product_skus s on s.id = st.product_sku_id
           where s.product_id = p.id and st.tenant_id = p.tenant_id
         ), 0) as totalAvailable,
         coalesce((
           select count(distinct vs.vendor_id)
           from vendor_skus vs
           inner join product_skus s on s.id = vs.product_sku_id
           where s.product_id = p.id and vs.tenant_id = p.tenant_id
             and vs.status = 'active'
         ), 0) as supplierCount
       from products p
       left join brands b on b.id = p.brand_id
       left join categories c on c.id = p.category_id
       where ${where}
       order by p.name collate nocase
       limit @limit offset @offset`,
    )
    .all(params) as Array<{
    id: string;
    name: string;
    productCode: string;
    brandId: string | null;
    brandName: string | null;
    categoryId: string | null;
    categoryName: string | null;
    productType: string;
    status: string;
    deletedAt: string | null;
    skuCount: number;
    totalAvailable: number;
    supplierCount: number;
  }>;

  const items: ProductListItem[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    productCode: r.productCode,
    brandId: r.brandId,
    brandName: r.brandName,
    categoryId: r.categoryId,
    categoryName: r.categoryName,
    productType: r.productType as ProductType,
    status: r.status as EntityStatus,
    deletedAt: r.deletedAt,
    skuCount: Number(r.skuCount) || 0,
    totalAvailable: Number(r.totalAvailable) || 0,
    supplierCount: Number(r.supplierCount) || 0,
  }));

  return { items, total, page, pageSize };
}

export function listVendorsLocal(
  query: VendorListQuery = {},
): PaginatedVendors {
  const db = getLocalDb();
  const { page, pageSize, offset } = pageParams(query.page, query.pageSize);
  const search = escapeLike(query.search?.trim().toLowerCase() ?? "");
  const status = query.status ?? "active";
  const groupId = query.groupId ?? "";

  const where = `
    v.tenant_id = @tenantId
    and ${statusFilterSql("v")}
    and (@groupId = '' or v.group_id = @groupId)
    and (
      @search = ''
      or lower(v.name) like '%' || @search || '%' escape '\\'
      or lower(v.vendor_code) like '%' || @search || '%' escape '\\'
      or lower(coalesce(v.city, '')) like '%' || @search || '%' escape '\\'
    )
  `;

  const params = {
    tenantId: DEMO_STORE_TENANT_ID,
    status,
    groupId,
    search,
    limit: pageSize,
    offset,
  };

  const total = (
    db
      .prepare(`select count(*) as cnt from vendors v where ${where}`)
      .get(params) as { cnt: number }
  ).cnt;

  const rows = db
    .prepare(
      `select
         v.id,
         v.name,
         v.vendor_code as vendorCode,
         v.group_id as groupId,
         g.name as groupName,
         v.status,
         v.deleted_at as deletedAt,
         v.city,
         (
           select c.name from vendor_contacts c
           where c.vendor_id = v.id and c.contact_type = 'PRIMARY'
           limit 1
         ) as primaryContactName,
         (
           select c.phone from vendor_contacts c
           where c.vendor_id = v.id and c.contact_type = 'PRIMARY'
           limit 1
         ) as primaryContactPhone,
         (
           select count(*) from vendor_skus vs
           where vs.vendor_id = v.id and vs.tenant_id = v.tenant_id
             and vs.status = 'active'
         ) as suppliedSkuCount
       from vendors v
       left join vendor_groups g on g.id = v.group_id
       where ${where}
       order by v.name collate nocase
       limit @limit offset @offset`,
    )
    .all(params) as Array<{
    id: string;
    name: string;
    vendorCode: string;
    groupId: string | null;
    groupName: string | null;
    status: string;
    deletedAt: string | null;
    city: string | null;
    primaryContactName: string | null;
    primaryContactPhone: string | null;
    suppliedSkuCount: number;
  }>;

  const items: VendorListItem[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    vendorCode: r.vendorCode,
    groupId: r.groupId,
    groupName: r.groupName,
    status: r.status as EntityStatus,
    deletedAt: r.deletedAt,
    city: r.city,
    primaryContactName: r.primaryContactName,
    primaryContactPhone: r.primaryContactPhone,
    suppliedSkuCount: Number(r.suppliedSkuCount) || 0,
  }));

  return { items, total, page, pageSize };
}

export function listPurchaseOrdersLocal(
  query: PurchaseOrderListQuery = {},
): PaginatedPurchaseOrders {
  const db = getLocalDb();
  const { page, pageSize, offset } = pageParams(query.page, query.pageSize);
  const search = escapeLike(query.search?.trim().toLowerCase() ?? "");
  const status = query.status ?? "";
  const vendorId = query.vendorId ?? "";
  const warehouseId = query.warehouseId ?? "";
  const dateFrom = query.dateFrom ?? "";
  const dateTo = query.dateTo ?? "";

  const where = `
    po.tenant_id = @tenantId
    and (@status = '' or po.status = @status)
    and (@vendorId = '' or po.vendor_id = @vendorId)
    and (@warehouseId = '' or po.warehouse_id = @warehouseId)
    and (@dateFrom = '' or po.order_date >= @dateFrom)
    and (@dateTo = '' or po.order_date <= @dateTo)
    and (
      @search = ''
      or lower(po.po_number) like '%' || @search || '%' escape '\\'
      or exists (
        select 1 from vendors v
        where v.id = po.vendor_id and lower(v.name) like '%' || @search || '%' escape '\\'
      )
    )
  `;

  const params = {
    tenantId: DEMO_STORE_TENANT_ID,
    status,
    vendorId,
    warehouseId,
    dateFrom,
    dateTo,
    search,
    limit: pageSize,
    offset,
  };

  const total = (
    db
      .prepare(`select count(*) as cnt from purchase_orders po where ${where}`)
      .get(params) as { cnt: number }
  ).cnt;

  const rows = db
    .prepare(
      `select
         po.id,
         po.po_number as poNumber,
         po.vendor_id as vendorId,
         coalesce(v.name, '—') as vendorName,
         po.warehouse_id as warehouseId,
         coalesce(w.name, '—') as warehouseName,
         po.status,
         po.order_date as orderDate,
         po.expected_date as expectedDate,
         po.total,
         (
           select count(*) from purchase_order_items i
           where i.purchase_order_id = po.id and i.tenant_id = po.tenant_id
         ) as itemCount
       from purchase_orders po
       left join vendors v on v.id = po.vendor_id
       left join warehouses w on w.id = po.warehouse_id
       where ${where}
       order by po.order_date desc, po.created_at desc
       limit @limit offset @offset`,
    )
    .all(params) as Array<{
    id: string;
    poNumber: string;
    vendorId: string;
    vendorName: string;
    warehouseId: string;
    warehouseName: string;
    status: string;
    orderDate: string;
    expectedDate: string | null;
    total: number;
    itemCount: number;
  }>;

  const items: PurchaseOrderListItem[] = rows.map((r) => ({
    id: r.id,
    poNumber: r.poNumber,
    vendorId: r.vendorId,
    vendorName: r.vendorName,
    warehouseId: r.warehouseId,
    warehouseName: r.warehouseName,
    status: r.status as PurchaseOrderStatus,
    orderDate: r.orderDate,
    expectedDate: r.expectedDate,
    total: Number(r.total) || 0,
    itemCount: Number(r.itemCount) || 0,
  }));

  return { items, total, page, pageSize };
}

export function getDashboardSummaryLocal(): DashboardSummary {
  const db = getLocalDb();
  const tenantId = DEMO_STORE_TENANT_ID;

  const totalProducts = (
    db
      .prepare("select count(*) as cnt from products where tenant_id = ?")
      .get(tenantId) as { cnt: number }
  ).cnt;
  const totalSkus = (
    db
      .prepare("select count(*) as cnt from product_skus where tenant_id = ?")
      .get(tenantId) as { cnt: number }
  ).cnt;
  const totalStockLines = (
    db
      .prepare("select count(*) as cnt from inventory_stock where tenant_id = ?")
      .get(tenantId) as { cnt: number }
  ).cnt;
  const lowStockItems = (
    db
      .prepare(
        `select count(*) as cnt
         from inventory_stock s
         inner join product_skus sku on sku.id = s.product_sku_id
         where s.tenant_id = ?
           and s.quantity_available <= sku.reorder_level`,
      )
      .get(tenantId) as { cnt: number }
  ).cnt;
  const pendingPurchaseOrders = (
    db
      .prepare(
        `select count(*) as cnt
         from purchase_orders
         where tenant_id = ?
           and status in ('DRAFT', 'SUBMITTED', 'PARTIALLY_RECEIVED')`,
      )
      .get(tenantId) as { cnt: number }
  ).cnt;
  const recentReceipts = (
    db
      .prepare(
        `select count(*) as cnt
         from goods_receipts
         where tenant_id = ?
           and status = 'POSTED'
           and received_at is not null
           and datetime(received_at) >= datetime('now', '-30 days')`,
      )
      .get(tenantId) as { cnt: number }
  ).cnt;

  return {
    totalProducts,
    totalSkus,
    totalStockLines,
    lowStockItems,
    pendingPurchaseOrders,
    recentReceipts,
  };
}

function roundMoney(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** Store calendar day in +05:00, matching the web owner overview. */
function businessToday(): string {
  const shifted = new Date(Date.now() + 5 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function todaySalesTotalsLocal(db: ReturnType<typeof getLocalDb>, tenantId: string) {
  const today = businessToday();
  const bounds = businessPeriodBounds(today, today);
  const params = { tenantId, start: bounds.startIso, end: bounds.endIso };
  const salesRow = db
    .prepare(
      `select count(*) as cnt, coalesce(sum(total), 0) as amount
       from sales
       where tenant_id = @tenantId
         and status = 'POSTED'
         and posted_at >= @start
         and posted_at < @end`,
    )
    .get(params) as { cnt: number; amount: number };
  const paymentRow = (
    method: "CASH" | "CARD",
  ) =>
    db
      .prepare(
        `select coalesce(sum(sp.amount), 0) as amount
         from sale_payments sp
         inner join sales s on s.id = sp.sale_id and s.tenant_id = sp.tenant_id
         where s.tenant_id = @tenantId
           and s.status = 'POSTED'
           and s.posted_at >= @start
           and s.posted_at < @end
           and sp.method = @method`,
      )
      .get({ ...params, method }) as { amount: number };

  return {
    salesCount: Number(salesRow.cnt),
    salesTotal: roundMoney(Number(salesRow.amount)),
    cashPayments: roundMoney(Number(paymentRow("CASH").amount)),
    cardPayments: roundMoney(Number(paymentRow("CARD").amount)),
  };
}

export function getCashierDashboardSummaryLocal(
  userId: string,
): CashierDashboardSummary {
  const db = getLocalDb();
  const tenantId = DEMO_STORE_TENANT_ID;
  const todayRow = db
    .prepare(`select date('now', 'localtime') as d`)
    .get() as { d: string };

  const heldBillsCount = countHeldBillsForCashierLocal(userId);

  const withdrawnRow = db
    .prepare(
      `select coalesce(sum(w.withdrawal_total), 0) as amount
       from till_withdrawals w
       inner join till_sessions t
         on t.id = w.till_session_id and t.tenant_id = w.tenant_id
       where w.tenant_id = @tenantId
         and t.user_id = @userId
         and date(w.created_at, 'localtime') = date('now', 'localtime')`,
    )
    .get({ tenantId, userId }) as { amount: number };

  const session = db
    .prepare(
      `select id, opening_balance, current_cash_balance, opened_at
       from till_sessions
       where tenant_id = @tenantId
         and user_id = @userId
         and status in ('PENDING_APPROVAL', 'OPEN', 'CLOSED_LIMIT')
         and opened_at is not null
       order by opened_at desc, created_at desc
       limit 1`,
    )
    .get({ tenantId, userId }) as
    | {
        id: string;
        opening_balance: number;
        current_cash_balance: number;
        opened_at: string;
      }
    | undefined;

  const cashWithdrawnAmount = roundMoney(Number(withdrawnRow.amount));
  if (!session) {
    return {
      date: todayRow.d,
      totalSalesAmount: 0,
      nonFbrSalesAmount: 0,
      cashReceivedAmount: 0,
      cardPaymentsAmount: 0,
      heldBillsCount,
      refundTotalAmount: 0,
      openingBalanceAmount: 0,
      cashInjectedAmount: 0,
      cashWithdrawnAmount,
      cashInHandAmount: 0,
    };
  }

  const injectedRow = db
    .prepare(
      `select coalesce(sum(amount), 0) as amount
       from till_cash_injections
       where tenant_id = @tenantId and till_session_id = @tillSessionId`,
    )
    .get({ tenantId, tillSessionId: session.id }) as { amount: number };

  const saleFilters = `
    s.tenant_id = @tenantId
    and s.status = 'POSTED'
    and s.posted_by = @userId
    and s.posted_at is not null
    and s.posted_at >= @openedAt
  `;
  const params = { tenantId, userId, openedAt: session.opened_at };

  const totalSalesRow = db
    .prepare(
      `select coalesce(sum(s.total), 0) as amount
       from sales s
       where ${saleFilters}`,
    )
    .get(params) as { amount: number };

  const nonFbrSalesRow = db
    .prepare(
      `select coalesce(sum(s.total), 0) as amount
       from sales s
       where ${saleFilters}
         and s.fbr_status = 'excluded'`,
    )
    .get(params) as { amount: number };

  const cashRow = db
    .prepare(
      `select coalesce(sum(sp.amount), 0) as amount
       from sale_payments sp
       inner join sales s on s.id = sp.sale_id and s.tenant_id = sp.tenant_id
       where ${saleFilters}
         and sp.method = 'CASH'`,
    )
    .get(params) as { amount: number };

  const cardRow = db
    .prepare(
      `select coalesce(sum(sp.amount), 0) as amount
       from sale_payments sp
       inner join sales s on s.id = sp.sale_id and s.tenant_id = sp.tenant_id
       where ${saleFilters}
         and sp.method = 'CARD'`,
    )
    .get(params) as { amount: number };

  const refundRow = db
    .prepare(
      `select coalesce(sum(refund_total), 0) as amount
       from sale_returns
       where tenant_id = @tenantId
         and status = 'COMPLETED'
         and refunded_by = @userId
         and refunded_at is not null
         and refunded_at >= @openedAt`,
    )
    .get(params) as { amount: number };

  return {
    date: todayRow.d,
    totalSalesAmount: roundMoney(Number(totalSalesRow.amount)),
    nonFbrSalesAmount: roundMoney(Number(nonFbrSalesRow.amount)),
    cashReceivedAmount: roundMoney(Number(cashRow.amount)),
    cardPaymentsAmount: roundMoney(Number(cardRow.amount)),
    heldBillsCount,
    refundTotalAmount: roundMoney(Number(refundRow.amount)),
    openingBalanceAmount: roundMoney(Number(session.opening_balance)),
    cashInjectedAmount: roundMoney(Number(injectedRow.amount)),
    cashWithdrawnAmount,
    cashInHandAmount: roundMoney(Number(session.current_cash_balance)),
  };
}

export function getManagerDashboardSummaryLocal(
  userId: string,
  seeAll = false,
  managerName = "",
): ManagerDashboardSummary {
  const db = getLocalDb();
  const tenantId = DEMO_STORE_TENANT_ID;
  const today = businessToday();

  const tillRow = db
    .prepare(
      `select coalesce(sum(withdrawal_total), 0) as amount
       from till_withdrawals
       where tenant_id = @tenantId
         and withdrawn_by_user_id = @userId
         and date(created_at, 'localtime') = date('now', 'localtime')`,
    )
    .get({ tenantId, userId }) as { amount: number };

  const returnCountRow = db
    .prepare(
      `select count(*) as cnt
       from sale_returns
       where tenant_id = @tenantId
         and status in ('PENDING', 'COMPLETED')
         and return_date = @today
         and coalesce(issued_by, processed_by) = @userId`,
    )
    .get({ tenantId, today, userId }) as { cnt: number };

  const tillCashCollectedAmount = roundMoney(Number(tillRow.amount));
  const drawers = listDrawerBalancesLocal({
    userId,
    managerName,
    seeAll,
  });
  const own = drawers.find((row) => row.managerUserId === userId);
  const submissionsTodayAll = listDrawerSubmissionsTodayLocal();
  const cashSubmissionsToday = seeAll
    ? submissionsTodayAll
    : submissionsTodayAll.filter((row) => row.managerUserId === userId);
  const cashSubmittedToday = roundMoney(
    cashSubmissionsToday.reduce((sum, row) => sum + row.amount, 0),
  );
  const cashierTillRows = db
    .prepare(
      `select userId, userName, tillName, status, currentCashBalance
       from (
         select user_id as userId,
                user_name as userName,
                till_name as tillName,
                status,
                current_cash_balance as currentCashBalance,
                row_number() over (
                  partition by user_id
                  order by coalesce(opened_at, created_at) desc
                ) as rn
         from till_sessions
         where tenant_id = @tenantId
       )
       where rn = 1
       order by userName asc, tillName asc`,
    )
    .all({ tenantId }) as {
    userId: string;
    userName: string;
    tillName: string;
    status: ManagerDashboardSummary["cashierTills"][number]["status"];
    currentCashBalance: number;
  }[];

  const salesTotals = todaySalesTotalsLocal(db, tenantId);

  const refundRow = db
    .prepare(
      `select count(*) as cnt, coalesce(sum(refund_total), 0) as amount
       from sale_returns
       where tenant_id = @tenantId
         and status = 'COMPLETED'
         and return_date = @today`,
    )
    .get({ tenantId, today }) as { cnt: number; amount: number };

  return {
    date: today,
    ...salesTotals,
    tillCashCollectedAmount,
    customerReturnCount: Number(returnCountRow.cnt),
    refundCount: Number(refundRow.cnt),
    refundTotal: roundMoney(Number(refundRow.amount)),
    drawerBalance: own?.balance ?? 0,
    drawers,
    cashSubmittedToday,
    cashSubmissionsToday,
    ownerCashBalance: seeAll ? getOwnerCashBalanceLocal(userId) : 0,
    cashierTills: cashierTillRows.map((row) => ({
      userId: row.userId,
      userName: row.userName?.trim() || "Cashier",
      tillName: row.tillName?.trim() || "till",
      status: row.status,
      currentCashBalance:
        row.status === "OPEN" ||
        row.status === "CLOSED_LIMIT" ||
        row.status === "PENDING_APPROVAL"
          ? roundMoney(Number(row.currentCashBalance))
          : 0,
    })),
  };
}

export function listManagerStockOverviewLocal(
  query: ManagerStockOverviewQuery = {},
): PaginatedManagerStockOverview {
  const db = getLocalDb();
  const tenantId = DEMO_STORE_TENANT_ID;
  const { page, pageSize, offset } = pageParams(query.page, query.pageSize);
  const warehouseId = query.warehouseId?.trim() ?? "";
  const search = escapeLike(query.q?.trim().toLowerCase() ?? "");
  const product = escapeLike(query.product?.trim().toLowerCase() ?? "");
  const skuFilter = escapeLike(query.sku?.trim().toLowerCase() ?? "");

  const whereParts = [
    "sku.tenant_id = @tenantId",
    "p.status = 'active'",
    "sku.status = 'active'",
    "w.status = 'active'",
  ];
  const params: Record<string, string | number> = { tenantId };

  if (warehouseId) {
    whereParts.push("w.id = @warehouseId");
    params.warehouseId = warehouseId;
  }
  if (product) {
    whereParts.push("lower(p.name) like @productTerm escape '\\'");
    params.productTerm = `%${product}%`;
  }
  if (skuFilter) {
    whereParts.push("lower(sku.sku) like @skuTerm escape '\\'");
    params.skuTerm = `%${skuFilter}%`;
  }
  if (search) {
    whereParts.push(
      `(lower(coalesce(sku.barcode, '')) like @search escape '\\'
        or lower(sku.variant_name) like @search escape '\\'
        or exists (
          select 1 from product_sku_barcodes b
          where b.product_sku_id = sku.id
            and b.tenant_id = sku.tenant_id
            and b.status = 'active'
            and lower(b.barcode) like @search escape '\\'
        ))`,
    );
    params.search = `%${search}%`;
  }
  if (
    query.floorQtyAtMost != null &&
    Number.isFinite(query.floorQtyAtMost) &&
    query.floorQtyAtMost >= 0
  ) {
    whereParts.push("coalesce(out.quantity, 0) <= @floorMax");
    params.floorMax = query.floorQtyAtMost;
  }
  if (
    query.warehouseQtyAtMost != null &&
    Number.isFinite(query.warehouseQtyAtMost) &&
    query.warehouseQtyAtMost >= 0
  ) {
    whereParts.push("coalesce(st.quantity_available, 0) <= @warehouseMax");
    params.warehouseMax = query.warehouseQtyAtMost;
  }

  const where = whereParts.join(" and ");
  const fromClause = `
    from product_skus sku
    inner join products p on p.id = sku.product_id and p.tenant_id = sku.tenant_id
    inner join warehouses w on w.tenant_id = sku.tenant_id
    left join inventory_stock st
      on st.tenant_id = sku.tenant_id
      and st.product_sku_id = sku.id
      and st.warehouse_id = w.id
    left join inventory_out_items out
      on out.tenant_id = sku.tenant_id
      and out.product_sku_id = sku.id
      and out.warehouse_id = w.id
  `;

  const countRow = db
    .prepare(`select count(*) as cnt ${fromClause} where ${where}`)
    .get(params) as { cnt: number };

  const totalsRow = db
    .prepare(
      `select
         coalesce(sum(coalesce(out.quantity, 0)), 0) as floorTotal,
         coalesce(sum(coalesce(st.quantity_available, 0)), 0) as warehouseTotal
       ${fromClause}
       where ${where}`,
    )
    .get(params) as { floorTotal: number; warehouseTotal: number };

  const rows = db
    .prepare(
      `select
         sku.id as productSkuId,
         p.name as productName,
         sku.variant_name as variantName,
         sku.sku as sku,
         sku.barcode as barcode,
         w.id as warehouseId,
         w.name as warehouseName,
         coalesce(out.quantity, 0) as floorQuantity,
         coalesce(st.quantity_available, 0) as warehouseQuantity,
         sku.reorder_level as reorderLevel
       ${fromClause}
       where ${where}
       order by p.name asc, sku.sku asc, w.name asc
       limit @limit offset @offset`,
    )
    .all({ ...params, limit: pageSize, offset }) as Array<{
      productSkuId: string;
      productName: string;
      variantName: string;
      sku: string;
      barcode: string | null;
      warehouseId: string;
      warehouseName: string;
      floorQuantity: number;
      warehouseQuantity: number;
      reorderLevel: number;
    }>;

  const items = rows.map((row) => {
    const floorQuantity = roundMoney(Number(row.floorQuantity));
    const warehouseQuantity = roundMoney(Number(row.warehouseQuantity));
    return {
      productSkuId: row.productSkuId,
      productName: row.productName,
      variantName: row.variantName,
      sku: row.sku,
      barcode: row.barcode,
      warehouseId: row.warehouseId,
      warehouseName: row.warehouseName,
      floorQuantity,
      warehouseQuantity,
      totalQuantity: roundMoney(floorQuantity + warehouseQuantity),
      reorderLevel: roundMoney(Number(row.reorderLevel)),
    };
  });

  return {
    items,
    total: Number(countRow.cnt),
    page,
    pageSize,
    floorTotal: roundMoney(Number(totalsRow.floorTotal)),
    warehouseTotal: roundMoney(Number(totalsRow.warehouseTotal)),
  };
}

export function listGoodsReceiptsLocal(
  query: GoodsReceiptListQuery = {},
): PaginatedGoodsReceipts {
  const db = getLocalDb();
  const { page, pageSize, offset } = pageParams(query.page, query.pageSize);
  const search = escapeLike(query.search?.trim().toLowerCase() ?? "");
  const status = query.status ?? "";
  const vendorId = query.vendorId ?? "";
  const warehouseId = query.warehouseId ?? "";
  // received_at is a UTC timestamp: match whole store (PK) days.
  const dateFrom = query.dateFrom ? businessDayStartUtc(query.dateFrom) : "";
  const dateTo = query.dateTo ? businessDayEndUtc(query.dateTo) : "";

  const where = `
    gr.tenant_id = @tenantId
    and (@status = '' or gr.status = @status)
    and (@vendorId = '' or gr.vendor_id = @vendorId)
    and (@warehouseId = '' or gr.warehouse_id = @warehouseId)
    and (@dateFrom = '' or gr.received_at >= @dateFrom)
    and (@dateTo = '' or gr.received_at <= @dateTo)
    and (
      @search = ''
      or lower(gr.receipt_number) like '%' || @search || '%' escape '\\'
      or lower(coalesce(gr.voucher_number, '')) like '%' || @search || '%' escape '\\'
      or lower(coalesce(po.po_number, '')) like '%' || @search || '%' escape '\\'
      or lower(coalesce(v.name, '')) like '%' || @search || '%' escape '\\'
    )
  `;

  const params = {
    tenantId: DEMO_STORE_TENANT_ID,
    status,
    vendorId,
    warehouseId,
    dateFrom,
    dateTo,
    search,
    limit: pageSize,
    offset,
  };

  const total = (
    db
      .prepare(
        `select count(*) as cnt
         from goods_receipts gr
         left join purchase_orders po on po.id = gr.purchase_order_id
         left join vendors v on v.id = gr.vendor_id
         where ${where}`,
      )
      .get(params) as { cnt: number }
  ).cnt;

  const rows = db
    .prepare(
      `select
         gr.id,
         gr.receipt_number as receiptNumber,
         gr.purchase_order_id as purchaseOrderId,
         coalesce(po.po_number, '—') as poNumber,
         gr.vendor_id as vendorId,
         v.name as vendorName,
         gr.warehouse_id as warehouseId,
         coalesce(w.name, '—') as warehouseName,
         gr.status,
         gr.received_at as receivedAt,
         gr.total,
         (
           select count(*) from goods_receipt_items i
           where i.goods_receipt_id = gr.id and i.tenant_id = gr.tenant_id
         ) as itemCount
       from goods_receipts gr
       left join purchase_orders po on po.id = gr.purchase_order_id
       left join vendors v on v.id = gr.vendor_id
       left join warehouses w on w.id = gr.warehouse_id
       where ${where}
       order by gr.received_at desc, gr.created_at desc
       limit @limit offset @offset`,
    )
    .all(params) as Array<{
    id: string;
    receiptNumber: string;
    purchaseOrderId: string;
    poNumber: string;
    vendorId: string | null;
    vendorName: string | null;
    warehouseId: string;
    warehouseName: string;
    status: string;
    receivedAt: string | null;
    total: number;
    itemCount: number;
  }>;

  return {
    items: rows.map((r) => ({
      id: r.id,
      receiptNumber: r.receiptNumber,
      purchaseOrderId: r.purchaseOrderId,
      poNumber: r.poNumber,
      vendorId: r.vendorId,
      vendorName: r.vendorName,
      warehouseId: r.warehouseId,
      warehouseName: r.warehouseName,
      status: r.status as GoodsReceiptStatus,
      receivedAt: r.receivedAt,
      total: Number(r.total),
      itemCount: Number(r.itemCount),
    })) as GoodsReceiptListItem[],
    total,
    page,
    pageSize,
  };
}

export function listVendorReturnsLocal(
  query: VendorReturnListQuery = {},
): PaginatedVendorReturns {
  const db = getLocalDb();
  const { page, pageSize, offset } = pageParams(query.page, query.pageSize);
  const search = escapeLike(query.search?.trim().toLowerCase() ?? "");
  const status = query.status ?? "";
  const vendorId = query.vendorId ?? "";
  const warehouseId = query.warehouseId ?? "";
  const dateFrom = query.dateFrom ?? "";
  const dateTo = query.dateTo ?? "";

  const where = `
    vr.tenant_id = @tenantId
    and (@status = '' or vr.status = @status)
    and (@vendorId = '' or vr.vendor_id = @vendorId)
    and (@warehouseId = '' or vr.warehouse_id = @warehouseId)
    and (@dateFrom = '' or vr.return_date >= @dateFrom)
    and (@dateTo = '' or vr.return_date <= @dateTo)
    and (
      @search = ''
      or lower(vr.return_number) like '%' || @search || '%' escape '\\'
      or exists (
        select 1 from vendors v
        where v.id = vr.vendor_id and lower(v.name) like '%' || @search || '%' escape '\\'
      )
    )
  `;

  const params = {
    tenantId: DEMO_STORE_TENANT_ID,
    status,
    vendorId,
    warehouseId,
    dateFrom,
    dateTo,
    search,
    limit: pageSize,
    offset,
  };

  const total = (
    db
      .prepare(`select count(*) as cnt from vendor_returns vr where ${where}`)
      .get(params) as { cnt: number }
  ).cnt;

  const rows = db
    .prepare(
      `select
         vr.id,
         vr.return_number as returnNumber,
         vr.vendor_id as vendorId,
         coalesce(v.name, '—') as vendorName,
         vr.warehouse_id as warehouseId,
         coalesce(w.name, '—') as warehouseName,
         vr.return_date as returnDate,
         vr.status,
         vr.total,
         (
           select count(*) from vendor_return_items i
           where i.vendor_return_id = vr.id and i.tenant_id = vr.tenant_id
         ) as itemCount
       from vendor_returns vr
       left join vendors v on v.id = vr.vendor_id
       left join warehouses w on w.id = vr.warehouse_id
       where ${where}
       order by vr.return_date desc, vr.created_at desc
       limit @limit offset @offset`,
    )
    .all(params) as Array<{
    id: string;
    returnNumber: string;
    vendorId: string;
    vendorName: string;
    warehouseId: string;
    warehouseName: string;
    returnDate: string;
    status: string;
    total: number;
    itemCount: number;
  }>;

  return {
    items: rows.map((r) => ({
      ...r,
      status: r.status as VendorReturnStatus,
      total: Number(r.total),
      itemCount: Number(r.itemCount),
    })) as VendorReturnListItem[],
    total,
    page,
    pageSize,
  };
}

export function listPendingVendorReturnsLocal(
  vendorId: string,
): import("@blackbox/shared").PendingVendorReturnLine[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select
         i.id as vendorReturnItemId,
         i.vendor_return_id as vendorReturnId,
         vr.return_number as returnNumber,
         i.product_sku_id as productSkuId,
         i.vendor_sku_id as vendorSkuId,
         coalesce(p.name, '—') as productName,
         coalesce(s.variant_name, '') as variantName,
         coalesce(s.sku, '—') as sku,
         i.reason,
         i.quantity,
         i.unit_cost as unitCost,
         pu.name as purchaseUnitName,
         i.units_per_purchase_unit as unitsPerPurchaseUnit
       from vendor_return_items i
       inner join vendor_returns vr on vr.id = i.vendor_return_id
       left join product_skus s on s.id = i.product_sku_id
       left join products p on p.id = s.product_id
       left join units pu on pu.id = i.purchase_unit_id
       where i.tenant_id = ?
         and vr.vendor_id = ?
         and i.settlement is null
       order by i.created_at, i.id`,
    )
    .all(DEMO_STORE_TENANT_ID, vendorId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const quantity = Number(r.quantity ?? 0);
    const unitCost = Number(r.unitCost ?? 0);
    const unitsPer = Number(r.unitsPerPurchaseUnit ?? 1) || 1;
    return {
      vendorReturnItemId: String(r.vendorReturnItemId),
      vendorReturnId: String(r.vendorReturnId),
      returnNumber: String(r.returnNumber),
      productSkuId: String(r.productSkuId),
      vendorSkuId: (r.vendorSkuId as string | null) ?? null,
      productName: String(r.productName ?? "—"),
      variantName: String(r.variantName ?? ""),
      sku: String(r.sku ?? "—"),
      reason: r.reason as import("@blackbox/shared").VendorReturnReason,
      quantity,
      unitCost,
      lineTotal: Math.round((quantity / unitsPer) * unitCost * 10000) / 10000,
      purchaseUnitName: (r.purchaseUnitName as string | null) ?? null,
      unitsPerPurchaseUnit: unitsPer,
    };
  });
}

export function lastPurchaseCostLocal(
  vendorId: string,
  productSkuId: string,
): number {
  const db = getLocalDb();
  const fromGr = db
    .prepare(
      `select i.receiving_unit_cost as unitCost
       from goods_receipt_items i
       inner join goods_receipts g on g.id = i.goods_receipt_id
       where i.tenant_id = ? and i.product_sku_id = ? and g.vendor_id = ?
         and g.status = 'POSTED'
       order by g.received_at desc, i.created_at desc
       limit 1`,
    )
    .get(DEMO_STORE_TENANT_ID, productSkuId, vendorId) as
    | { unitCost: number }
    | undefined;
  if (fromGr) return Number(fromGr.unitCost ?? 0);

  const fromPo = db
    .prepare(
      `select i.unit_cost as unitCost
       from purchase_order_items i
       inner join purchase_orders po on po.id = i.purchase_order_id
       where i.tenant_id = ? and i.product_sku_id = ? and po.vendor_id = ?
       order by po.updated_at desc
       limit 1`,
    )
    .get(DEMO_STORE_TENANT_ID, productSkuId, vendorId) as
    | { unitCost: number }
    | undefined;
  if (fromPo) return Number(fromPo.unitCost ?? 0);

  const fromVs = db
    .prepare(
      `select purchase_price as unitCost
       from vendor_skus
       where tenant_id = ? and vendor_id = ? and product_sku_id = ?
         and status = 'active'
       limit 1`,
    )
    .get(DEMO_STORE_TENANT_ID, vendorId, productSkuId) as
    | { unitCost: number }
    | undefined;
  return Number(fromVs?.unitCost ?? 0);
}

export function vendorReturnableQuantityLocal(
  vendorId: string,
  productSkuId: string,
  warehouseId: string,
): number {
  const db = getLocalDb();
  const receivedRow = db
    .prepare(
      `select coalesce(sum(
         i.received_quantity * coalesce(i.units_per_purchase_unit, 1)
         + coalesce(i.bonus_quantity, 0)
       ), 0) as receivedBase
       from goods_receipt_items i
       inner join goods_receipts g on g.id = i.goods_receipt_id
       where i.tenant_id = @tenantId
         and i.product_sku_id = @productSkuId
         and g.vendor_id = @vendorId
         and g.warehouse_id = @warehouseId
         and g.status = 'POSTED'`,
    )
    .get({
      tenantId: DEMO_STORE_TENANT_ID,
      productSkuId,
      vendorId,
      warehouseId,
    }) as { receivedBase: number };
  const returnedRow = db
    .prepare(
      `select coalesce(sum(i.quantity), 0) as returnedBase
       from vendor_return_items i
       inner join vendor_returns vr on vr.id = i.vendor_return_id
       where i.tenant_id = @tenantId
         and i.product_sku_id = @productSkuId
         and vr.vendor_id = @vendorId
         and vr.warehouse_id = @warehouseId`,
    )
    .get({
      tenantId: DEMO_STORE_TENANT_ID,
      productSkuId,
      vendorId,
      warehouseId,
    }) as { returnedBase: number };
  const stockRow = db
    .prepare(
      `select coalesce(quantity_available, 0) as warehouseBase
       from inventory_stock
       where tenant_id = @tenantId
         and product_sku_id = @productSkuId
         and warehouse_id = @warehouseId`,
    )
    .get({
      tenantId: DEMO_STORE_TENANT_ID,
      productSkuId,
      warehouseId,
    }) as { warehouseBase: number } | undefined;

  const receivedBase = Number(receivedRow.receivedBase ?? 0);
  const returnedBase = Number(returnedRow.returnedBase ?? 0);
  const warehouseBase = Number(stockRow?.warehouseBase ?? 0);
  const net = Math.max(0, receivedBase - returnedBase);
  return Math.min(warehouseBase, net);
}

export function listPoNumbersLocal(): string[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select po_number as poNumber from purchase_orders where tenant_id = @tenantId`,
    )
    .all({ tenantId: DEMO_STORE_TENANT_ID }) as Array<{ poNumber: string }>;
  return rows.map((r) => String(r.poNumber));
}

export function listReceiptNumbersLocal(): string[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select receipt_number as receiptNumber from goods_receipts where tenant_id = @tenantId`,
    )
    .all({ tenantId: DEMO_STORE_TENANT_ID }) as Array<{ receiptNumber: string }>;
  return rows.map((r) => String(r.receiptNumber));
}

export function listOutNumbersLocal(): string[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select out_number as outNumber from inventory_outs where tenant_id = @tenantId`,
    )
    .all({ tenantId: DEMO_STORE_TENANT_ID }) as Array<{ outNumber: string }>;
  return rows.map((r) => String(r.outNumber));
}

export function listOutReturnNumbersLocal(): string[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select return_number as returnNumber from inventory_out_returns where tenant_id = @tenantId`,
    )
    .all({ tenantId: DEMO_STORE_TENANT_ID }) as Array<{ returnNumber: string }>;
  return rows.map((r) => String(r.returnNumber));
}

export function listInventoryOutsLocal(
  query: InventoryOutListQuery = {},
): PaginatedInventoryOuts {
  const db = getLocalDb();
  const { page, pageSize, offset } = pageParams(query.page, query.pageSize);
  const search = escapeLike(query.search?.trim().toLowerCase() ?? "");
  const warehouseId = query.warehouseId ?? "";
  const dateFrom = query.dateFrom ?? "";
  const dateTo = query.dateTo ?? "";

  const where = `
    io.tenant_id = @tenantId
    and (@warehouseId = '' or io.warehouse_id = @warehouseId)
    and (@dateFrom = '' or io.out_date >= @dateFrom)
    and (@dateTo = '' or io.out_date <= @dateTo)
    and (
      @search = ''
      or lower(io.out_number) like '%' || @search || '%' escape '\\'
      or lower(coalesce(io.reference, '')) like '%' || @search || '%' escape '\\'
    )
  `;

  const params = {
    tenantId: DEMO_STORE_TENANT_ID,
    warehouseId,
    dateFrom,
    dateTo,
    search,
    limit: pageSize,
    offset,
  };

  const total = (
    db
      .prepare(`select count(*) as cnt from inventory_outs io where ${where}`)
      .get(params) as { cnt: number }
  ).cnt;

  const rows = db
    .prepare(
      `select
         io.id,
         io.out_number as outNumber,
         io.warehouse_id as warehouseId,
         coalesce(w.name, '—') as warehouseName,
         io.out_date as outDate,
         io.reference,
         io.status,
         io.total,
         (
           select count(*) from inventory_out_lines i
           where i.inventory_out_id = io.id and i.tenant_id = io.tenant_id
         ) as itemCount
       from inventory_outs io
       left join warehouses w on w.id = io.warehouse_id
       where ${where}
       order by io.out_date desc, io.created_at desc
       limit @limit offset @offset`,
    )
    .all(params) as Array<{
    id: string;
    outNumber: string;
    warehouseId: string;
    warehouseName: string;
    outDate: string;
    reference: string | null;
    status: string;
    total: number;
    itemCount: number;
  }>;

  return {
    items: rows.map((row) => ({
      id: row.id,
      outNumber: row.outNumber,
      warehouseId: row.warehouseId,
      warehouseName: row.warehouseName,
      outDate: row.outDate.slice(0, 10),
      reference: row.reference,
      status: row.status as PaginatedInventoryOuts["items"][number]["status"],
      total: Number(row.total),
      itemCount: Number(row.itemCount),
    })),
    total,
    page,
    pageSize,
  };
}

export function listInventoryOutReturnsLocal(
  query: InventoryOutReturnListQuery = {},
): PaginatedInventoryOutReturns {
  const db = getLocalDb();
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(Math.max(1, query.pageSize ?? 25), 100);
  const offset = (page - 1) * pageSize;
  const warehouseId = query.warehouseId ?? "";
  const dateFrom = query.dateFrom ?? "";
  const dateTo = query.dateTo ?? "";
  const search = escapeLike(query.search?.trim().toLowerCase() ?? "");

  const where = `
    r.tenant_id = @tenantId
    and (@warehouseId = '' or r.warehouse_id = @warehouseId)
    and (@dateFrom = '' or r.return_date >= @dateFrom)
    and (@dateTo = '' or r.return_date <= @dateTo)
    and (@search = '' or lower(r.return_number) like '%' || @search || '%' escape '\\')
  `;

  const params = {
    tenantId: DEMO_STORE_TENANT_ID,
    warehouseId,
    dateFrom,
    dateTo,
    search,
    limit: pageSize,
    offset,
  };

  const total = (
    db
      .prepare(`select count(*) as cnt from inventory_out_returns r where ${where}`)
      .get(params) as { cnt: number }
  ).cnt;

  const rows = db
    .prepare(
      `select
         r.id,
         r.return_number as returnNumber,
         r.warehouse_id as warehouseId,
         coalesce(w.name, '—') as warehouseName,
         r.return_date as returnDate,
         r.status,
         r.total,
         (
           select count(*) from inventory_out_return_items i
           where i.inventory_out_return_id = r.id and i.tenant_id = r.tenant_id
         ) as itemCount
       from inventory_out_returns r
       left join warehouses w on w.id = r.warehouse_id
       where ${where}
       order by r.return_date desc, r.created_at desc
       limit @limit offset @offset`,
    )
    .all(params) as Array<{
    id: string;
    returnNumber: string;
    warehouseId: string;
    warehouseName: string;
    returnDate: string;
    status: string;
    total: number;
    itemCount: number;
  }>;

  return {
    items: rows.map((r) => ({
      ...r,
      status: r.status as InventoryOutReturnStatus,
      total: Number(r.total),
      itemCount: Number(r.itemCount),
    })),
    total,
    page,
    pageSize,
  };
}

export function inventoryOutReturnableQuantityLocal(
  warehouseId: string,
  productSkuId: string,
): { quantityAvailable: number } {
  return {
    quantityAvailable: getInventoryOutBalanceQtyLocal(warehouseId, productSkuId),
  };
}

export function listHoldNumbersLocal(): string[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select sale_number as saleNumber from sales
       where tenant_id = @tenantId and status = 'DRAFT' and sync_status = 'local'`,
    )
    .all({ tenantId: DEMO_STORE_TENANT_ID }) as Array<{ saleNumber: string }>;
  return rows.map((r) => String(r.saleNumber));
}

export function listSaleNumbersLocal(): string[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select sale_number as saleNumber from sales where tenant_id = @tenantId`,
    )
    .all({ tenantId: DEMO_STORE_TENANT_ID }) as Array<{ saleNumber: string }>;
  return rows.map((r) => String(r.saleNumber));
}

export function listSalesLocal(query: SaleListQuery = {}): PaginatedSales {
  const db = getLocalDb();
  const { page, pageSize, offset } = pageParams(query.page, query.pageSize);
  const search = escapeLike(query.search?.trim().toLowerCase() ?? "");
  const warehouseId = query.warehouseId ?? "";
  const status = query.status ?? "";
  // posted_at is a UTC timestamp: match whole store (PK) days.
  const dateFrom = query.dateFrom ? businessDayStartUtc(query.dateFrom) : "";
  const dateTo = query.dateTo ? businessDayEndUtc(query.dateTo) : "";
  const hasFocClause =
    query.hasFoc === true
      ? `and exists (
           select 1 from sale_lines sl
           where sl.sale_id = s.id and sl.tenant_id = s.tenant_id
             and coalesce(sl.foc_quantity, 0) > 0
         )`
      : query.hasFoc === false
        ? `and not exists (
             select 1 from sale_lines sl
             where sl.sale_id = s.id and sl.tenant_id = s.tenant_id
               and coalesce(sl.foc_quantity, 0) > 0
           )`
        : "";

  const where = `
    s.tenant_id = @tenantId
    and (@warehouseId = '' or s.warehouse_id = @warehouseId)
    and (@status = '' or s.status = @status)
    and (s.status <> 'DRAFT' or s.sync_status = 'local')
    and (@postedBy = '' or s.posted_by = @postedBy)
    and (@dateFrom = '' or s.posted_at >= @dateFrom)
    and (@dateTo = '' or s.posted_at <= @dateTo)
    and (@search = '' or lower(s.sale_number) like '%' || @search || '%' escape '\\')
    ${hasFocClause}
  `;

  const params = {
    tenantId: DEMO_STORE_TENANT_ID,
    warehouseId,
    status,
    postedBy: query.postedBy ?? "",
    dateFrom,
    dateTo,
    search,
    limit: pageSize,
    offset,
  };

  const total = (
    db.prepare(`select count(*) as cnt from sales s where ${where}`).get(params) as {
      cnt: number;
    }
  ).cnt;

  const rows = db
    .prepare(
      `select
         s.id,
         s.sale_number as saleNumber,
         s.warehouse_id as warehouseId,
         coalesce(w.name, '—') as warehouseName,
         s.status,
         s.total,
         s.fbr_status as fbrStatus,
         s.posted_at as postedAt,
         (
           select count(*) from sale_lines l
           where l.sale_id = s.id and l.tenant_id = s.tenant_id
         ) as itemCount
       from sales s
       left join warehouses w on w.id = s.warehouse_id
       where ${where}
       order by
         case when s.status = 'DRAFT' then s.updated_at else coalesce(s.posted_at, s.created_at) end desc,
         s.created_at desc
       limit @limit offset @offset`,
    )
    .all(params) as Array<{
    id: string;
    saleNumber: string;
    warehouseId: string;
    warehouseName: string;
    status: string;
    total: number;
    fbrStatus: string | null;
    postedAt: string | null;
    itemCount: number;
  }>;

  return {
    items: rows.map((r) => ({
      id: r.id,
      saleNumber: r.saleNumber,
      warehouseId: r.warehouseId,
      warehouseName: r.warehouseName,
      status: r.status as SaleStatus,
      total: Number(r.total),
      itemCount: Number(r.itemCount),
      postedAt: r.postedAt,
      fbrStatus: asFbrInvoiceStatus(r.fbrStatus),
    })),
    total,
    page,
    pageSize,
  };
}

function focClause(hasFoc: "" | "yes" | "no", saleIdSql: string): string {
  if (hasFoc === "yes") {
    return `and exists (
      select 1 from sale_lines sl
      where sl.sale_id = ${saleIdSql} and sl.tenant_id = s.tenant_id
        and coalesce(sl.foc_quantity, 0) > 0
    )`;
  }
  if (hasFoc === "no") {
    return `and not exists (
      select 1 from sale_lines sl
      where sl.sale_id = ${saleIdSql} and sl.tenant_id = s.tenant_id
        and coalesce(sl.foc_quantity, 0) > 0
    )`;
  }
  return "";
}

export function listSaleRegisterLocal(
  query: SaleRegisterQuery = {},
): PaginatedSaleRegister {
  const db = getLocalDb();
  const { page, pageSize, offset } = pageParams(query.page, query.pageSize);
  const search = escapeLike(query.search?.trim().toLowerCase() ?? "");
  const warehouseId = query.warehouseId ?? "";
  const kind = query.kind ?? "";
  const status = query.status ?? "";
  const dateFrom = query.dateFrom ?? "";
  const dateTo = query.dateTo ?? "";
  const hasFoc: "" | "yes" | "no" =
    query.hasFoc === true ? "yes" : query.hasFoc === false ? "no" : "";
  const params = {
    tenantId: DEMO_STORE_TENANT_ID,
    warehouseId,
    kind,
    status,
    dateFrom,
    dateTo,
    // Sales use UTC timestamps; returns use date-only return_date.
    saleFrom: dateFrom ? businessDayStartUtc(dateFrom) : "",
    saleTo: dateTo ? businessDayEndUtc(dateTo) : "",
    search,
    limit: pageSize,
    offset,
  };
  const saleWhere = `
    s.tenant_id = @tenantId
    and (@kind = '' or @kind = 'sale')
    and (@warehouseId = '' or s.warehouse_id = @warehouseId)
    and (@status = '' or s.status = @status)
    and (@saleFrom = '' or coalesce(s.posted_at, s.created_at) >= @saleFrom)
    and (@saleTo = '' or coalesce(s.posted_at, s.created_at) <= @saleTo)
    and (@search = '' or lower(s.sale_number) like '%' || @search || '%' escape '\\')
    ${focClause(hasFoc, "s.id")}
  `;
  const returnWhere = `
    r.tenant_id = @tenantId
    and (@kind = '' or @kind = 'return')
    and (@warehouseId = '' or r.warehouse_id = @warehouseId)
    and (@status = '' or r.status = @status)
    and (@dateFrom = '' or r.return_date >= @dateFrom)
    and (@dateTo = '' or r.return_date <= @dateTo)
    and (
      @search = ''
      or lower(r.return_number) like '%' || @search || '%' escape '\\'
      or lower(coalesce(sale.sale_number, '')) like '%' || @search || '%' escape '\\'
    )
    ${focClause(hasFoc, "r.sale_id").replaceAll("s.tenant_id", "r.tenant_id")}
  `;
  const union = `
    select
      s.id as id,
      'sale' as kind,
      s.sale_number as number,
      null as relatedSaleNumber,
      s.warehouse_id as warehouseId,
      coalesce(w.name, '—') as warehouseName,
      s.status as status,
      (
        select count(*) from sale_lines l
        where l.sale_id = s.id and l.tenant_id = s.tenant_id
      ) as itemCount,
      s.total as amount,
      coalesce(s.posted_at, s.created_at) as at,
      s.fbr_status as fbrStatus
    from sales s
    left join warehouses w on w.id = s.warehouse_id
    where ${saleWhere}
    union all
    select
      r.id,
      'return',
      r.return_number,
      nullif(sale.sale_number, ''),
      r.warehouse_id,
      coalesce(w.name, '—'),
      r.status,
      (
        select count(*) from sale_return_lines l
        where l.sale_return_id = r.id and l.tenant_id = r.tenant_id
      ),
      r.refund_total,
      coalesce(r.created_at, r.return_date),
      null
    from sale_returns r
    left join sales sale on sale.id = r.sale_id
    left join warehouses w on w.id = r.warehouse_id
    where ${returnWhere}
  `;

  const total = (
    db
      .prepare(`select count(*) as cnt from (${union}) register_rows`)
      .get(params) as { cnt: number }
  ).cnt;

  const rows = db
    .prepare(
      `select * from (${union}) register_rows
       order by at desc
       limit @limit offset @offset`,
    )
    .all(params) as Array<{
    id: string;
    kind: string;
    number: string;
    relatedSaleNumber: string | null;
    warehouseId: string;
    warehouseName: string;
    status: string;
    itemCount: number;
    amount: number;
    at: string | null;
    fbrStatus: string | null;
  }>;

  return {
    items: rows.map((row) => ({
      id: row.id,
      kind: row.kind as SaleRegisterKind,
      number: row.number,
      relatedSaleNumber: row.relatedSaleNumber,
      warehouseId: row.warehouseId,
      warehouseName: row.warehouseName,
      status: row.status,
      itemCount: Number(row.itemCount),
      amount: Number(row.amount),
      at: row.at,
      fbrStatus: asFbrInvoiceStatus(row.fbrStatus),
    })),
    total,
    page,
    pageSize,
  };
}

export function listSaleReturnsLocal(
  query: SaleReturnListQuery = {},
): PaginatedSaleReturns {
  const db = getLocalDb();
  const { page, pageSize, offset } = pageParams(query.page, query.pageSize);
  const search = escapeLike(query.search?.trim().toLowerCase() ?? "");
  const warehouseId = query.warehouseId ?? "";
  const saleId = query.saleId ?? "";
  const dateFrom = query.dateFrom ?? "";
  const dateTo = query.dateTo ?? "";
  const hasFocClause =
    query.hasFoc === true
      ? `and exists (
           select 1 from sale_lines sl
           where sl.sale_id = r.sale_id and sl.tenant_id = r.tenant_id
             and coalesce(sl.foc_quantity, 0) > 0
         )`
      : query.hasFoc === false
        ? `and not exists (
             select 1 from sale_lines sl
             where sl.sale_id = r.sale_id and sl.tenant_id = r.tenant_id
               and coalesce(sl.foc_quantity, 0) > 0
           )`
        : "";

  const where = `
    r.tenant_id = @tenantId
    and (@warehouseId = '' or r.warehouse_id = @warehouseId)
    and (@saleId = '' or r.sale_id = @saleId)
    and (@dateFrom = '' or r.return_date >= @dateFrom)
    and (@dateTo = '' or r.return_date <= @dateTo)
    and (
      @search = ''
      or lower(r.return_number) like '%' || @search || '%' escape '\\'
      or lower(coalesce(s.sale_number, '')) like '%' || @search || '%' escape '\\'
    )
    ${hasFocClause}
  `;

  const params = {
    tenantId: DEMO_STORE_TENANT_ID,
    warehouseId,
    saleId,
    dateFrom,
    dateTo,
    search,
    limit: pageSize,
    offset,
  };

  const total = (
    db.prepare(`select count(*) as cnt from sale_returns r left join sales s on s.id = r.sale_id where ${where}`).get(params) as {
      cnt: number;
    }
  ).cnt;

  const sumRow = db
    .prepare(
      `select coalesce(sum(r.refund_total), 0) as refundTotalSum
       from sale_returns r
       left join sales s on s.id = r.sale_id
       where ${where}`,
    )
    .get(params) as { refundTotalSum: number };

  const rows = db
    .prepare(
      `select
         r.id,
         r.return_number as returnNumber,
         r.sale_id as saleId,
         coalesce(s.sale_number, '—') as saleNumber,
         r.warehouse_id as warehouseId,
         coalesce(w.name, '—') as warehouseName,
         r.return_date as returnDate,
         r.status,
         r.refund_total as refundTotal,
         r.refund_method as refundMethod,
         coalesce(r.issued_by_name, r.processed_by_name, '') as issuedByName,
         r.refunded_by_name as refundedByName,
         r.created_at as createdAt,
         (
           select count(*) from sale_return_lines l
           where l.sale_return_id = r.id and l.tenant_id = r.tenant_id
         ) as lineCount
       from sale_returns r
       left join sales s on s.id = r.sale_id
       left join warehouses w on w.id = r.warehouse_id
       where ${where}
       order by r.return_date desc, r.created_at desc
       limit @limit offset @offset`,
    )
    .all(params) as Array<{
    id: string;
    returnNumber: string;
    saleId: string;
    saleNumber: string;
    warehouseId: string;
    warehouseName: string;
    returnDate: string;
    status: string;
    refundTotal: number;
    refundMethod: string;
    issuedByName: string;
    refundedByName: string | null;
    lineCount: number;
    createdAt: string;
  }>;

  const items: SaleReturnListItem[] = rows.map((r) => ({
    id: r.id,
    returnNumber: r.returnNumber,
    saleId: r.saleId,
    saleNumber: r.saleNumber,
    warehouseId: r.warehouseId,
    warehouseName: r.warehouseName,
    returnDate: r.returnDate,
    status: r.status as SaleReturnListItem["status"],
    refundTotal: Number(r.refundTotal),
    refundMethod: r.refundMethod as SaleReturnListItem["refundMethod"],
    lineCount: Number(r.lineCount),
    issuedByName: String(r.issuedByName ?? "").trim() || null,
    refundedByName: String(r.refundedByName ?? "").trim() || null,
    createdAt: r.createdAt,
  }));

  return {
    items,
    total,
    page,
    pageSize,
    refundTotalSum: Number(sumRow.refundTotalSum),
  };
}
