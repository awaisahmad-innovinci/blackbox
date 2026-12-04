const BASE_ACTIVITY_LOG_EVENT_TYPES = [
  "sale.held_discarded",
  "sale.line_removed",
  "sale.line_qty_adjusted",
  "sale.foc_posted",
  "sale.return_posted",
  "sale.return_issued",
  "sale.return_refunded",
  "till.opened",
  "till.cash_collected",
  "till.cash_injected",
  "till.limit_reached",
  "till.withdrawn_full",
  "till.reopened",
  "till.closed",
  "sale.posted",
  "purchase_order.created",
  "goods_receipt.posted",
  "inventory_out.posted",
  "inventory_out_return.posted",
  "vendor_return.posted",
  "cash_expense.recorded",
  "drawer.opened",
  "drawer.submitted",
  "drawer.submission_accepted",
  "drawer.submission_rejected",
  "vendor.paid",
  "auth.login",
  "auth.logout",
] as const;

/** Things whose add / edit / delete is logged automatically by the API (plain-word labels). */
export const CRUD_ACTIVITY_ENTITIES = {
  product: "Product",
  product_sku: "Product size",
  product_sku_barcode: "Barcode",
  brand: "Brand",
  category: "Category",
  unit: "Unit",
  warehouse: "Warehouse",
  location: "Location",
  vendor_group: "Vendor group",
  vendor: "Vendor",
  vendor_contact: "Vendor contact",
  vendor_sku: "Vendor product",
  purchase_order: "Purchase order",
  user: "User",
  role: "Role",
  device: "Device",
  shop: "Shop settings",
} as const;

export type CrudActivityEntity = keyof typeof CRUD_ACTIVITY_ENTITIES;
const CRUD_ACTIONS = { added: "added", edited: "changed", deleted: "deleted" } as const;
type CrudActivityEventType = `${CrudActivityEntity}.${keyof typeof CRUD_ACTIONS}`;

/** Other actions logged automatically, or page views. */
const EXTRA_ACTIVITY_LOG_EVENTS = {
  "price.changed": "Price changed",
  "sale.voided": "Sale voided",
  "purchase_order.sent": "Purchase order sent",
  "purchase_order.cancelled": "Purchase order cancelled",
  "goods_receipt.draft_saved": "Purchase voucher draft saved",
  "goods_receipt.cancelled": "Purchase voucher cancelled",
  "inventory_out.cancelled": "Inventory out cancelled",
  "inventory_out_return.cancelled": "Inventory out return cancelled",
  "vendor_return.settled": "Vendor return settled",
  "owner_cash.added": "Owner cash added",
  "user.roles_changed": "User roles changed",
  "role.permissions_changed": "Role permissions changed",
  "page.viewed": "Page opened",
} as const;

export type ActivityLogEventType =
  | (typeof BASE_ACTIVITY_LOG_EVENT_TYPES)[number]
  | keyof typeof EXTRA_ACTIVITY_LOG_EVENTS
  | CrudActivityEventType;

const CRUD_ACTIVITY_LOG_EVENT_LABELS = Object.fromEntries(
  Object.entries(CRUD_ACTIVITY_ENTITIES).flatMap(([key, label]) =>
    Object.entries(CRUD_ACTIONS).map(([action, word]) => [
      `${key}.${action}`,
      `${label} ${word}`,
    ]),
  ),
) as Record<CrudActivityEventType, string>;

export const ACTIVITY_LOG_EVENT_TYPES: readonly ActivityLogEventType[] = [
  ...BASE_ACTIVITY_LOG_EVENT_TYPES,
  ...(Object.keys(EXTRA_ACTIVITY_LOG_EVENTS) as (keyof typeof EXTRA_ACTIVITY_LOG_EVENTS)[]),
  ...(Object.keys(CRUD_ACTIVITY_LOG_EVENT_LABELS) as CrudActivityEventType[]),
];

export type ActivityLogItem = {
  id: string;
  eventType: ActivityLogEventType;
  actorUserId: string;
  actorName: string;
  supervisorUserId: string | null;
  supervisorName: string | null;
  subjectUserId: string | null;
  subjectName: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type ActivityLogListQuery = {
  dateFrom?: string;
  dateTo?: string;
  eventType?: ActivityLogEventType;
  page?: number;
  pageSize?: number;
};

export type PaginatedActivityLogs = {
  items: ActivityLogItem[];
  total: number;
  page: number;
  pageSize: number;
};

export type CreateActivityLogRequest = {
  id?: string;
  eventType: ActivityLogEventType;
  actorUserId: string;
  supervisorUserId?: string | null;
  subjectUserId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
};

export const ACTIVITY_LOG_EVENT_LABELS: Record<ActivityLogEventType, string> = {
  "sale.held_discarded": "Held bill discarded",
  "sale.line_removed": "Sale line removed",
  "sale.line_qty_adjusted": "Sale line quantity adjusted",
  "sale.foc_posted": "FOC sale posted",
  "sale.return_posted": "Customer sale return",
  "sale.return_issued": "Return voucher issued",
  "sale.return_refunded": "Return refund completed",
  "till.opened": "Till opened",
  "till.cash_collected": "Cash collected from till",
  "till.cash_injected": "Cash injected into till",
  "till.limit_reached": "Till cash limit reached",
  "till.withdrawn_full": "Till fully withdrawn",
  "till.reopened": "Till reopened",
  "till.closed": "Till closed",
  "sale.posted": "Sale posted",
  "purchase_order.created": "Purchase order created",
  "goods_receipt.posted": "Purchase order received",
  "inventory_out.posted": "Inventory out posted",
  "inventory_out_return.posted": "Inventory out return posted",
  "vendor_return.posted": "Vendor return posted",
  "cash_expense.recorded": "Expense recorded",
  "drawer.opened": "Manager drawer opened",
  "drawer.submitted": "Cash submitted to owner",
  "drawer.submission_accepted": "Cash submission accepted",
  "drawer.submission_rejected": "Cash submission rejected",
  "vendor.paid": "Vendor payment",
  "auth.login": "Signed in",
  "auth.logout": "Signed out",
  ...EXTRA_ACTIVITY_LOG_EVENTS,
  ...CRUD_ACTIVITY_LOG_EVENT_LABELS,
};

/** Pages whose opening is logged ("Ali opened the Tax report page"). Lists, forms and the POS screen are not. */
const IMPORTANT_PAGES: [RegExp, string][] = [
  [/^\/reports\/taxes$/, "Tax report"],
  [/^\/inventory\/reports$/, "Inventory In/Out report"],
  [/^\/sales\/stock-overview$/, "Stock overview"],
  [/^\/cash-flow$/, "Cash flow"],
  [/^\/activity$/, "Activity log"],
  [/^\/sales\/returns\/(?!new)[^/]+$/, "Return details"],
  [/^\/sales\/(?!new|held|till|returns|refund-return|stock-overview)[^/]+$/, "Sale details"],
  [/^\/purchase-orders\/(?!new)[^/]+$/, "Purchase order details"],
  [/^\/goods-receipts\/[^/]+$/, "Purchase voucher details"],
  [/^\/products\/(?!new)[^/]+$/, "Product details"],
  [/^\/skus\/[^/]+$/, "Product size details"],
  [/^\/vendors\/payments$/, "Vendor payments"],
  [/^\/vendors\/(?!new)[^/]+$/, "Vendor details"],
  [/^\/users$/, "Users"],
  [/^\/users\/[^/]+$/, "User details"],
  [/^\/devices$/, "Devices"],
  [/^\/devices\/[^/]+$/, "Device details"],
  [/^\/settings$/, "Settings"],
];

/** Readable page name if opening this path should be logged, else null. Works for desktop and web (/app/...) paths. */
export function importantPageName(path: string): string | null {
  const p = path.replace(/^\/app(?=\/|$)/, "").replace(/\/$/, "") || "/";
  return IMPORTANT_PAGES.find(([re]) => re.test(p))?.[1] ?? null;
}
