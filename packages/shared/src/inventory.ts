/** Inventory / warehouse domain enums and DTOs. */

export const ENTITY_STATUSES = ["active", "inactive"] as const;
export type EntityStatus = (typeof ENTITY_STATUSES)[number];

export const ENTITY_STATUS_FILTERS = [...ENTITY_STATUSES, "all", "deleted"] as const;
export type EntityStatusFilter = (typeof ENTITY_STATUS_FILTERS)[number];

export const UNIT_TYPES = ["count", "weight", "volume", "length", "other"] as const;
export type UnitType = (typeof UNIT_TYPES)[number];

export const INVENTORY_MOVEMENT_TYPES = [
  "OPENING_BALANCE",
  "PURCHASE_RECEIPT",
  "SALE",
  "SALE_RETURN",
  "STOCK_ADJUSTMENT",
  "TRANSFER_IN",
  "TRANSFER_OUT",
  "RETURN",
  "INVENTORY_OUT",
  "INVENTORY_OUT_RETURN",
] as const;
export type InventoryMovementType = (typeof INVENTORY_MOVEMENT_TYPES)[number];

/** Human-readable labels for in/out report and movement lists. */
export const INVENTORY_MOVEMENT_TYPE_LABELS: Record<
  InventoryMovementType,
  string
> = {
  OPENING_BALANCE: "Opening balance",
  PURCHASE_RECEIPT: "Purchase receipt",
  SALE: "Sale",
  SALE_RETURN: "Sale return",
  STOCK_ADJUSTMENT: "Stock adjustment",
  TRANSFER_IN: "Transfer in",
  TRANSFER_OUT: "Transfer out",
  RETURN: "Vendor return",
  INVENTORY_OUT: "Inventory out",
  INVENTORY_OUT_RETURN: "Inventory out return",
};

export function inventoryMovementTypeLabel(
  type: InventoryMovementType,
): string {
  return INVENTORY_MOVEMENT_TYPE_LABELS[type] ?? type;
}

/** POS sales/returns adjust floor balance via sale entities, not warehouse stock. */
export function inventoryMovementAffectsWarehouseStock(
  movementType: InventoryMovementType,
  referenceType?: string | null,
): boolean {
  if (referenceType === "inventory_adjustment") return false;
  return movementType !== "SALE" && movementType !== "SALE_RETURN";
}

export const INVENTORY_ADJUSTMENT_LOCATIONS = ["WAREHOUSE", "FLOOR"] as const;
export type InventoryAdjustmentLocation =
  (typeof INVENTORY_ADJUSTMENT_LOCATIONS)[number];

export const INVENTORY_ADJUSTMENT_REASONS = ["LOST", "STOLEN"] as const;
export type InventoryAdjustmentReason =
  (typeof INVENTORY_ADJUSTMENT_REASONS)[number];

export const INVENTORY_ADJUSTMENT_REASON_LABELS: Record<
  InventoryAdjustmentReason,
  string
> = {
  LOST: "Lost",
  STOLEN: "Stolen",
};

export const INVENTORY_ADJUSTMENT_LOCATION_LABELS: Record<
  InventoryAdjustmentLocation,
  string
> = {
  WAREHOUSE: "Warehouse",
  FLOOR: "Floor",
};

export function isInventoryAdjustmentLocation(
  value: string,
): value is InventoryAdjustmentLocation {
  return (INVENTORY_ADJUSTMENT_LOCATIONS as readonly string[]).includes(value);
}

export function isInventoryAdjustmentReason(
  value: string,
): value is InventoryAdjustmentReason {
  return (INVENTORY_ADJUSTMENT_REASONS as readonly string[]).includes(value);
}

export type InventoryAdjustmentDetail = {
  id: string;
  warehouseId: string;
  warehouseName: string;
  productSkuId: string;
  sku: string;
  variantName: string;
  location: InventoryAdjustmentLocation;
  quantity: number;
  reason: InventoryAdjustmentReason;
  createdByUserId: string | null;
  approvedByUserId: string | null;
  createdAt: string;
};

export type CreateInventoryAdjustmentRequest = {
  warehouseId: string;
  location: InventoryAdjustmentLocation;
  quantity: number;
  reason: InventoryAdjustmentReason;
  ownerCode: string;
};

export const INVENTORY_OUT_STATUSES = ["POSTED", "CANCELLED"] as const;
export type InventoryOutStatus = (typeof INVENTORY_OUT_STATUSES)[number];

export const VENDOR_RETURN_STATUSES = ["OPEN", "SETTLED"] as const;
export type VendorReturnStatus = (typeof VENDOR_RETURN_STATUSES)[number];

export const VENDOR_RETURN_REASONS = [
  "EXPIRED",
  "BROKEN",
  "DAMAGED",
  "OTHER",
] as const;
export type VendorReturnReason = (typeof VENDOR_RETURN_REASONS)[number];

export const VENDOR_RETURN_REASON_LABELS: Record<VendorReturnReason, string> = {
  EXPIRED: "Expired",
  BROKEN: "Broken",
  DAMAGED: "Damaged",
  OTHER: "Other",
};

export const VENDOR_RETURN_SETTLEMENTS = ["CASHBACK", "REPLACE"] as const;
export type VendorReturnSettlement = (typeof VENDOR_RETURN_SETTLEMENTS)[number];

export const VENDOR_RETURN_SETTLEMENT_LABELS: Record<
  VendorReturnSettlement,
  string
> = {
  CASHBACK: "Cashback",
  REPLACE: "Replace",
};

export const PURCHASE_ORDER_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "CANCELLED",
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const GOODS_RECEIPT_STATUSES = [
  "DRAFT",
  "POSTED",
  "CANCELLED",
] as const;
export type GoodsReceiptStatus = (typeof GOODS_RECEIPT_STATUSES)[number];

export const VENDOR_LEDGER_ENTRY_TYPES = ["CHARGE", "PAYMENT"] as const;
export type VendorLedgerEntryType = (typeof VENDOR_LEDGER_ENTRY_TYPES)[number];

export const VENDOR_PAYMENT_METHODS = ["CASH", "BANK"] as const;
export type VendorPaymentMethod = (typeof VENDOR_PAYMENT_METHODS)[number];

/** One charge or payment on a vendor's account. Credit owed is charges minus payments. */
export interface VendorLedgerEntry {
  id: string;
  vendorId: string;
  entryType: VendorLedgerEntryType;
  amount: number;
  goodsReceiptId: string | null;
  receiptNumber: string | null;
  paymentMethod: VendorPaymentMethod | null;
  referenceNumber: string | null;
  note: string;
  occurredAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface VendorLedger {
  credit: number;
  entries: VendorLedgerEntry[];
}

export interface RecordVendorPaymentRequest {
  amount: number;
  method: VendorPaymentMethod;
  referenceNumber?: string;
  note?: string;
}

export interface VendorPaymentListItem {
  id: string;
  vendorId: string;
  vendorName: string;
  amount: number;
  receiptNumber: string | null;
  paymentMethod: VendorPaymentMethod | null;
  referenceNumber: string | null;
  note: string;
  occurredAt: string;
}

export interface VendorPaymentListQuery {
  search?: string;
  vendorId?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedVendorPayments {
  items: VendorPaymentListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface VendorCreditSummary {
  vendorId: string;
  vendorName: string;
  charges: number;
  payments: number;
  credit: number;
}

export interface VendorCreditLedger {
  totalCredit: number;
  vendors: VendorCreditSummary[];
}

export interface VendorCreditQuery {
  vendorId?: string;
}

export const VENDOR_CONTACT_TYPES = [
  "PRIMARY",
  "OTHER",
  "MANAGER",
  "SALESPERSON",
] as const;
export type VendorContactType = (typeof VENDOR_CONTACT_TYPES)[number];

export const PAYMENT_TERMS = [
  "CASH",
  "7_DAYS",
  "15_DAYS",
  "30_DAYS",
  "45_DAYS",
  "BILL_TO_BILL",
  "CUSTOM",
] as const;
export type PaymentTerms = (typeof PAYMENT_TERMS)[number];

export const PAYMENT_TERMS_LABELS: Record<PaymentTerms, string> = {
  CASH: "Cash",
  "7_DAYS": "7 Days",
  "15_DAYS": "15 Days",
  "30_DAYS": "30 Days",
  "45_DAYS": "45 Days",
  BILL_TO_BILL: "Bill to bill",
  CUSTOM: "Custom",
};

export const PRODUCT_TYPES = [
  "STOCK_ITEM",
  "CONSUMABLE",
  "RESALABLE",
] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

export const PRODUCT_TYPE_LABELS: Record<ProductType, string> = {
  STOCK_ITEM: "Stock Item",
  CONSUMABLE: "Consumable",
  RESALABLE: "Resalable Product",
};

/** Fixed Demo Store tenant id used for Phase A single-user desktop (no auth). */
export const DEMO_STORE_TENANT_ID = "a0000000-0000-4000-8000-000000000001";

export interface DashboardSummary {
  totalProducts: number;
  totalSkus: number;
  totalStockLines: number;
  lowStockItems: number;
  pendingPurchaseOrders: number;
  recentReceipts: number;
}

/** POS cashier dashboard — today's sales metrics from local device data. */
export interface CashierDashboardSummary {
  /** Local calendar date (YYYY-MM-DD). */
  date: string;
  totalSalesAmount: number;
  /** Posted simple bills (not sent to FBR) for today. */
  nonFbrSalesAmount: number;
  cashReceivedAmount: number;
  cardPaymentsAmount: number;
  heldBillsCount: number;
  refundTotalAmount: number;
  /** Till opening float for the open till. Zero when no till is open. */
  openingBalanceAmount: number;
  /** Manager injections into the open till this session. Zero when no till is open. */
  cashInjectedAmount: number;
  /** Cash collected from this cashier today, across tills. Clears the next local day. */
  cashWithdrawnAmount: number;
  /** Cash in the open till. Zero when no till is open. */
  cashInHandAmount: number;
}

/** Manager reports — floor (POS out) vs warehouse stock per SKU. */
export interface ManagerStockOverviewRow {
  productSkuId: string;
  productName: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  warehouseId: string;
  warehouseName: string;
  floorQuantity: number;
  warehouseQuantity: number;
  totalQuantity: number;
  reorderLevel: number;
}

export interface ManagerStockOverviewQuery {
  warehouseId?: string;
  /** Barcode or variant name substring. */
  q?: string;
  /** Product name substring. */
  product?: string;
  /** SKU code substring. */
  sku?: string;
  /** Show rows where floor qty is at or below this value. */
  floorQtyAtMost?: number;
  /** Show rows where warehouse qty is at or below this value. */
  warehouseQtyAtMost?: number;
  page?: number;
  pageSize?: number;
}

export interface PaginatedManagerStockOverview {
  items: ManagerStockOverviewRow[];
  total: number;
  page: number;
  pageSize: number;
  floorTotal: number;
  warehouseTotal: number;
}

export interface VendorContactInput {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface RequiredVendorContactInput {
  name: string;
  phone: string;
  email?: string | null;
}

export interface VendorContact {
  id: string;
  contactType: VendorContactType;
  name: string | null;
  phone: string | null;
  email: string | null;
}

export interface VendorGroup {
  id: string;
  name: string;
  description: string;
  status: EntityStatus;
  deletedAt?: string | null;
}

export interface TaxonomyListQuery {
  /** Omit or leave unset → active only (dropdowns). Use `"all"` for management lists. */
  status?: EntityStatusFilter;
  q?: string;
}

export interface CreateVendorGroupRequest {
  name: string;
  description?: string;
  status?: EntityStatus;
}

export type UpdateVendorGroupRequest = CreateVendorGroupRequest;

export interface VendorListItem {
  id: string;
  name: string;
  vendorCode: string;
  groupId: string | null;
  groupName: string | null;
  status: EntityStatus;
  deletedAt?: string | null;
  city: string | null;
  primaryContactName: string | null;
  primaryContactPhone: string | null;
  suppliedSkuCount: number;
}

export interface VendorDetail {
  id: string;
  name: string;
  vendorCode: string;
  groupId: string | null;
  groupName: string | null;
  status: EntityStatus;
  deletedAt?: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
  salesTarget: number | null;
  creditLimit: number | null;
  paymentTerms: PaymentTerms | null;
  taxNumber: string | null;
  notes: string;
  contacts: VendorContact[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateVendorRequest {
  name: string;
  vendorCode?: string;
  groupId?: string | null;
  status?: EntityStatus;
  primaryContact: RequiredVendorContactInput;
  otherContact?: VendorContactInput;
  managerContact: RequiredVendorContactInput;
  salespersonContact?: VendorContactInput;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  postalCode?: string | null;
  salesTarget?: number | null;
  creditLimit?: number | null;
  paymentTerms?: PaymentTerms | null;
  taxNumber?: string | null;
  notes?: string;
}

export type UpdateVendorRequest = CreateVendorRequest;

export interface VendorListQuery {
  search?: string;
  status?: EntityStatusFilter;
  groupId?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedVendors {
  items: VendorListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface VendorSku {
  id: string;
  vendorId: string;
  productSkuId: string;
  vendorSkuCode: string | null;
  purchasePrice: number;
  purchaseUnitId: string | null;
  purchaseUnitName: string | null;
  purchaseUnitAbbreviation?: string | null;
  unitsPerPurchaseUnit: number;
  /** Base unit label from product SKU (for pc ordering). */
  baseUnitName?: string | null;
  minimumOrderQuantity: number;
  leadTimeDays: number;
  isPreferred: boolean;
  status: EntityStatus;
  notes: string;
  productName: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  /** Present when list is requested with warehouseId. */
  quantityAvailable?: number;
}

export interface CreateVendorSkuRequest {
  vendorId: string;
  productSkuId: string;
  vendorSkuCode?: string | null;
  purchasePrice: number;
  purchaseUnitId?: string | null;
  unitsPerPurchaseUnit?: number;
  minimumOrderQuantity?: number;
  leadTimeDays?: number;
  isPreferred?: boolean;
  notes?: string;
}

export interface UpdateVendorSkuRequest {
  vendorSkuCode?: string | null;
  purchasePrice?: number;
  purchaseUnitId?: string | null;
  unitsPerPurchaseUnit?: number;
  minimumOrderQuantity?: number;
  leadTimeDays?: number;
  isPreferred?: boolean;
  notes?: string;
  status?: EntityStatus;
}

/** Cashier-facing SKU title: variant, then size, else product name. */
export function formatSkuVariantSizeLabel(input: {
  productName: string;
  variantName: string;
  sizeValue?: string | null;
  sizeUnit?: string | null;
}): string {
  const variant = input.variantName.trim();
  const sizeVal = (input.sizeValue ?? "").trim();
  const sizeUnit = (input.sizeUnit ?? "").trim();
  const size = [sizeVal, sizeUnit].filter(Boolean).join(" ");
  if (variant && size) return `${variant} · ${size}`;
  if (variant) return variant;
  if (size) return size;
  const product = input.productName.trim();
  return product || "—";
}

export interface SkuSearchResult {
  id: string;
  productId: string;
  productName: string;
  variantName: string;
  sizeValue?: string | null;
  sizeUnit?: string | null;
  sku: string;
  barcode: string | null;
  /** Present when search includes warehouseId. */
  quantityAvailable?: number;
  /** Present when search includes warehouseId. */
  costPrice?: number;
  /** Present when resolved via barcode scan. */
  scannedQuantityMultiplier?: number;
  unitsPerPurchaseUnit?: number;
  baseUnitName?: string | null;
  purchaseUnitName?: string | null;
  sellingPrice?: number;
  sellingPricePerPurchaseUnit?: number | null;
  /** Default POS line discount % for this SKU. */
  saleDiscountPercent?: number;
  gstPercent?: number;
  hsCode?: string | null;
}

/** Tenant-wide barcode lookup for duplicate detection (any SKU/product status). */
export interface SkuBarcode {
  id: string;
  productSkuId: string;
  barcode: string;
  status: EntityStatus;
  quantityMultiplier: number;
}

export interface CreateSkuBarcodeRequest {
  barcode: string;
  quantityMultiplier?: number;
}

/** First warehouse quantity the owner already has, posted as OPENING_BALANCE. */
export interface OpeningStockRequest {
  warehouseId: string;
  quantity: number;
  reason?: string;
}

export type SellUnit = "pc" | "box";
export type OrderUnit = SellUnit;

export function isBoxUnit(unit: {
  name?: string | null;
  abbreviation?: string | null;
}): boolean {
  const abbr = (unit.abbreviation ?? "").trim().toLowerCase();
  const name = (unit.name ?? "").trim().toLowerCase();
  return abbr === "box" || name === "box";
}

export function purchaseUnitAllowsPackSize(input: {
  name?: string | null;
  abbreviation?: string | null;
}): boolean {
  return isBoxUnit(input);
}

/** Minimum pieces per box when purchase unit is Box. */
export const MIN_UNITS_PER_BOX_PURCHASE_UNIT = 2;

export function unitsPerPurchaseUnitMinimum(purchaseUnit: {
  name?: string | null;
  abbreviation?: string | null;
}): number {
  return purchaseUnitAllowsPackSize(purchaseUnit)
    ? MIN_UNITS_PER_BOX_PURCHASE_UNIT
    : 1;
}

export function defaultUnitsPerPurchaseUnit(purchaseUnit: {
  name?: string | null;
  abbreviation?: string | null;
}): number {
  return unitsPerPurchaseUnitMinimum(purchaseUnit);
}

export function validateUnitsPerPurchaseUnit(
  raw: number,
  purchaseUnit: { name?: string | null; abbreviation?: string | null },
  options?: { valueLabel?: string },
): string | null {
  const label = options?.valueLabel ?? "Units / purchase unit";
  const min = unitsPerPurchaseUnitMinimum(purchaseUnit);
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    if (min > 1) {
      return `${label} must be at least ${min} when purchase unit is Box`;
    }
    return `${label} must be greater than zero`;
  }
  if (n < min) {
    if (min > 1) {
      return `${label} must be at least ${min} when purchase unit is Box`;
    }
    return `${label} must be at least ${min}`;
  }
  return null;
}

export function poAllowsOrderUnitChoice(input: {
  purchaseUnitName?: string | null;
  purchaseUnitAbbreviation?: string | null;
}): boolean {
  return purchaseUnitAllowsPackSize({
    name: input.purchaseUnitName,
    abbreviation: input.purchaseUnitAbbreviation,
  });
}

export function normalizeUnitsPerPurchaseUnit(
  unitsPer: number,
  purchaseUnit: { name?: string | null; abbreviation?: string | null },
): number {
  if (!purchaseUnitAllowsPackSize(purchaseUnit)) return 1;
  const n = Number(unitsPer);
  if (!Number.isFinite(n) || n <= 0) return MIN_UNITS_PER_BOX_PURCHASE_UNIT;
  return n;
}

export function toPurchaseQuantity(
  displayQuantity: number,
  orderUnit: OrderUnit,
  unitsPerPurchaseUnit: number,
): number {
  const unitsPer = unitsPerPurchaseUnit > 0 ? unitsPerPurchaseUnit : 1;
  if (orderUnit === "box") return round4(displayQuantity);
  return round4(displayQuantity / unitsPer);
}

export function toDisplayQuantity(
  purchaseQuantity: number,
  orderUnit: OrderUnit,
  unitsPerPurchaseUnit: number,
): number {
  const unitsPer = unitsPerPurchaseUnit > 0 ? unitsPerPurchaseUnit : 1;
  if (orderUnit === "box") return round4(purchaseQuantity);
  return round4(purchaseQuantity * unitsPer);
}

export function displayPurchaseUnitCost(
  purchasePrice: number,
  orderUnit: OrderUnit,
  unitsPerPurchaseUnit: number,
): number {
  if (orderUnit === "box") return round4(purchasePrice);
  return pieceCostFromPurchase(purchasePrice, unitsPerPurchaseUnit);
}

export function defaultOrderUnitForScan(
  scannedQuantityMultiplier: number,
  unitsPerPurchaseUnit: number,
): OrderUnit {
  const unitsPer = unitsPerPurchaseUnit > 0 ? unitsPerPurchaseUnit : 1;
  return scannedQuantityMultiplier >= unitsPer && unitsPer > 1 ? "box" : "pc";
}

export function lineTotalForPurchase(input: {
  displayQuantity: number;
  purchasePrice: number;
  unitsPerPurchaseUnit: number;
  orderUnit?: OrderUnit;
}): {
  purchaseQuantity: number;
  displayQuantity: number;
  displayUnitCost: number;
  lineTotal: number;
} {
  const orderUnit = input.orderUnit ?? "box";
  const purchaseQuantity = toPurchaseQuantity(
    input.displayQuantity,
    orderUnit,
    input.unitsPerPurchaseUnit,
  );
  const displayUnitCost = displayPurchaseUnitCost(
    input.purchasePrice,
    orderUnit,
    input.unitsPerPurchaseUnit,
  );
  const displayQuantity = round4(input.displayQuantity);
  return {
    purchaseQuantity,
    displayQuantity,
    displayUnitCost,
    lineTotal: roundMoney4(displayQuantity * displayUnitCost),
  };
}

export function formatPoOrderQuantity(item: {
  quantity: number;
  orderUnit?: OrderUnit;
  unitsPerPurchaseUnit: number;
  purchaseUnitName?: string | null;
  baseUnitName?: string | null;
}): string {
  const orderUnit = item.orderUnit ?? "box";
  const displayQty = toDisplayQuantity(
    item.quantity,
    orderUnit,
    item.unitsPerPurchaseUnit,
  );
  const unitLabel =
    orderUnit === "box"
      ? (item.purchaseUnitName ?? "box")
      : (item.baseUnitName ?? "pc");
  return `${displayQty.toLocaleString()} ${unitLabel}`;
}

export function poOrderUnitLabel(
  orderUnit?: OrderUnit,
  purchaseUnitName?: string | null,
  baseUnitName?: string | null,
): string {
  const unit = orderUnit ?? "box";
  return unit === "box"
    ? (purchaseUnitName ?? "box")
    : (baseUnitName ?? "pc");
}

export function lineTotalForScan(input: {
  quantityMultiplier: number;
  unitsPerPurchaseUnit: number;
  sellingPrice: number;
  sellingPricePerPurchaseUnit: number | null;
  quantity?: number;
  sellUnit?: SellUnit;
}): { baseQuantity: number; unitPrice: number; lineTotal: number } {
  const multiplier = input.quantityMultiplier > 0 ? input.quantityMultiplier : 1;
  const unitsPerBox =
    input.unitsPerPurchaseUnit > 0 ? input.unitsPerPurchaseUnit : 1;
  const sellUnit = input.sellUnit ?? (multiplier > 1 ? "box" : "pc");
  const count =
    input.quantity != null && input.quantity > 0 ? input.quantity : multiplier;

  if (sellUnit === "box" && unitsPerBox > 1) {
    const boxCount =
      multiplier >= unitsPerBox ? count / unitsPerBox : count / multiplier;
    const baseQuantity = round4(boxCount * unitsPerBox);
    const unitPrice =
      input.sellingPricePerPurchaseUnit ??
      round4(input.sellingPrice * unitsPerBox);
    return {
      baseQuantity,
      unitPrice,
      lineTotal: round4(boxCount * unitPrice),
    };
  }

  const baseQuantity = round4(count);
  return {
    baseQuantity,
    unitPrice: input.sellingPrice,
    lineTotal: round4(baseQuantity * input.sellingPrice),
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export interface SkuBarcodeLookupResult {
  id: string;
  productId: string;
  productName: string;
  productStatus: EntityStatus;
  variantName: string;
  sku: string;
  barcode: string | null;
  sizeValue: string | null;
  sizeUnit: string | null;
  baseUnitId: string | null;
  baseUnitName: string | null;
  purchaseUnitId: string | null;
  purchaseUnitName: string | null;
  unitsPerPurchaseUnit: number;
  costPrice: number;
  gstPercent: number;
  hsCode: string | null;
  sellingPrice: number;
  sellingPricePerPurchaseUnit: number | null;
  reorderLevel: number;
  minimumStockLevel: number;
  maximumStockLevel: number | null;
  trackInventory: boolean;
  status: EntityStatus;
  /** Present when resolved via barcode scan. */
  scannedQuantityMultiplier?: number;
}

export interface SkuDetail {
  id: string;
  productId: string;
  productName: string;
  productCode: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  barcodes: SkuBarcode[];
  sizeValue: string | null;
  sizeUnit: string | null;
  baseUnitId: string | null;
  baseUnitName: string | null;
  purchaseUnitId: string | null;
  purchaseUnitName: string | null;
  unitsPerPurchaseUnit: number;
  costPrice: number;
  gstPercent: number;
  hsCode: string | null;
  saleType?: string;
  sellingPrice: number;
  sellingPricePerPurchaseUnit: number | null;
  saleDiscountPercent: number;
  reorderLevel: number;
  minimumStockLevel: number;
  maximumStockLevel: number | null;
  trackInventory: boolean;
  status: EntityStatus;
  deletedAt?: string | null;
}

export interface SkuSupplier {
  vendorSkuId: string;
  vendorId: string;
  vendorName: string;
  vendorCode: string;
  purchasePrice: number;
  minimumOrderQuantity: number;
  leadTimeDays: number;
  isPreferred: boolean;
  purchaseUnitName: string | null;
  unitsPerPurchaseUnit: number;
}

export interface UnitListItem {
  id: string;
  name: string;
  abbreviation: string;
  type: string;
  status: EntityStatus;
}

export interface Brand {
  id: string;
  name: string;
  description: string;
  status: EntityStatus;
  deletedAt?: string | null;
}

export interface CreateBrandRequest {
  name: string;
  description?: string;
  status?: EntityStatus;
}

export type UpdateBrandRequest = CreateBrandRequest;

export interface Category {
  id: string;
  name: string;
  description: string;
  status: EntityStatus;
  deletedAt?: string | null;
}

export interface CreateCategoryRequest {
  name: string;
  description?: string;
  status?: EntityStatus;
}

export type UpdateCategoryRequest = CreateCategoryRequest;

export interface ProductListItem {
  id: string;
  name: string;
  productCode: string;
  brandId: string | null;
  brandName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  productType: ProductType;
  status: EntityStatus;
  deletedAt?: string | null;
  skuCount: number;
  totalAvailable: number;
  supplierCount: number;
}

export interface ProductDetail {
  id: string;
  name: string;
  productCode: string;
  /** Stable CSV / master-data key; matches cloud `products.import_key`. */
  importKey?: string | null;
  brandId: string | null;
  brandName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  productType: ProductType;
  description: string;
  imagePath: string | null;
  status: EntityStatus;
  deletedAt?: string | null;
  totalOnHand: number;
  totalReserved: number;
  totalAvailable: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProductRequest {
  name: string;
  brandId: string;
  categoryId: string;
  productType?: ProductType;
  description?: string;
  status?: EntityStatus;
}

export type UpdateProductRequest = CreateProductRequest;

export interface ProductListQuery {
  search?: string;
  brandId?: string;
  categoryId?: string;
  status?: EntityStatusFilter;
  page?: number;
  pageSize?: number;
}

export interface PaginatedProducts {
  items: ProductListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ProductSkuDetail {
  id: string;
  productId: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  sizeValue: string | null;
  sizeUnit: string | null;
  baseUnitId: string | null;
  baseUnitName: string | null;
  purchaseUnitId: string | null;
  purchaseUnitName: string | null;
  unitsPerPurchaseUnit: number;
  costPrice: number;
  gstPercent: number;
  hsCode: string | null;
  saleType?: string;
  sellingPrice: number;
  sellingPricePerPurchaseUnit: number | null;
  saleDiscountPercent: number;
  reorderLevel: number;
  minimumStockLevel: number;
  maximumStockLevel: number | null;
  trackInventory: boolean;
  status: EntityStatus;
  deletedAt?: string | null;
}

export interface CreateProductSkuRequest {
  variantName: string;
  sku?: string;
  barcode?: string | null;
  sizeValue?: string | null;
  sizeUnit?: string | null;
  baseUnitId: string;
  purchaseUnitId: string;
  unitsPerPurchaseUnit: number;
  costPrice: number;
  gstPercent?: number;
  hsCode?: string | null;
  saleType?: string;
  sellingPrice: number;
  sellingPricePerPurchaseUnit?: number | null;
  saleDiscountPercent?: number;
  reorderLevel?: number;
  minimumStockLevel?: number;
  maximumStockLevel?: number | null;
  trackInventory?: boolean;
  status?: EntityStatus;
}

export type UpdateProductSkuRequest = CreateProductSkuRequest & { sku: string };

/** Next SKU for a product: `{productCode}-01`, `{productCode}-02`, … */
export function nextSkuCode(
  productCode: string,
  existingSkus: string[],
): string {
  const prefix = `${productCode}-`;
  let max = 0;
  for (const sku of existingSkus) {
    if (!sku.startsWith(prefix)) continue;
    const suffix = sku.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) continue;
    const n = Number(suffix);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `${prefix}${String(max + 1).padStart(2, "0")}`;
}

export function roundMoney4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Display money. Whole amounts omit decimals; amounts with cents show two places. */
export function formatMoney(value: number): string {
  const amount = Number.isFinite(value) ? value : 0;
  const rounded = Math.round(amount * 100) / 100;
  const whole = rounded === Math.trunc(rounded);
  return rounded.toLocaleString(undefined, {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

export function pieceCostFromPurchase(
  purchasePrice: number,
  unitsPerPurchaseUnit: number,
): number {
  const unitsPer = unitsPerPurchaseUnit > 0 ? unitsPerPurchaseUnit : 1;
  return roundMoney4(purchasePrice / unitsPer);
}

/** Vendor link purchase price per purchase unit from catalog cost per base unit. */
export function vendorPurchasePriceFromSku(input: {
  costPrice: number;
  unitsPerPurchaseUnit: number;
}): number {
  const unitsPer =
    input.unitsPerPurchaseUnit > 0 ? input.unitsPerPurchaseUnit : 1;
  return roundMoney4(input.costPrice * unitsPer);
}

/** Markup on cost: cost 100 + margin 40% → 140 */
export function sellingPriceFromCostMargin(
  cost: number,
  marginPercent: number,
): number {
  return roundMoney4(cost * (1 + marginPercent / 100));
}

/** Cost including GST: cost 100 + GST 18% → 118 */
export function costWithGst(cost: number, gstPercent: number): number {
  const gst = Number.isFinite(gstPercent) ? Math.max(0, gstPercent) : 0;
  return roundMoney4(cost * (1 + gst / 100));
}

/** GST-inclusive selling price: margin applied on cost + GST base. */
export function sellingPriceFromCostMarginGst(
  cost: number,
  gstPercent: number,
  marginPercent: number,
): number {
  const base = costWithGst(cost, gstPercent);
  return roundMoney4(base * (1 + marginPercent / 100));
}

/** Inverse of sellingPriceFromCostMarginGst: margin % implied by sale over cost + GST. */
export function marginPercentFromCostSellingGst(
  cost: number,
  gstPercent: number,
  sellingPrice: number,
): number | null {
  if (!Number.isFinite(sellingPrice)) return null;
  const base = costWithGst(cost, gstPercent);
  if (!(base > 0)) return null;
  return roundMoney4((sellingPrice / base - 1) * 100);
}

/** Split a GST-inclusive amount into ex-GST and GST portions. */
export function splitInclusiveGst(
  inclusiveAmount: number,
  gstPercent: number,
): { exGst: number; gstAmount: number } {
  const gst = Number.isFinite(gstPercent) ? Math.max(0, gstPercent) : 0;
  if (gst <= 0) {
    return { exGst: roundMoney4(inclusiveAmount), gstAmount: 0 };
  }
  const exGst = roundMoney4(inclusiveAmount / (1 + gst / 100));
  return { exGst, gstAmount: roundMoney4(inclusiveAmount - exGst) };
}

/** Weighted average unit cost after a purchase receipt (base-unit qty and cost). */
export function weightedAvgUnitCost(
  oldQty: number,
  oldCost: number,
  newQty: number,
  newCost: number,
): number {
  if (oldQty <= 0) return roundMoney4(newCost);
  return roundMoney4((oldQty * oldCost + newQty * newCost) / (oldQty + newQty));
}

export function clampDiscountPercent(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  if (value > 100) return 100;
  return value;
}

/** Line total after a percent discount on qty × unit cost. */
export function lineTotalAfterDiscount(
  qty: number,
  unitCost: number,
  discountPercent: number,
): number {
  const pct = clampDiscountPercent(discountPercent);
  return roundMoney4(qty * unitCost * (1 - pct / 100));
}

/** Goods receipt line total: discounted base + per-line tax amounts. */
export function goodsReceiptLineTotal(
  qty: number,
  unitCost: number,
  discountPercent: number,
  saleTax = 0,
  advTax = 0,
  gst = 0,
): number {
  return roundMoney4(
    lineTotalAfterDiscount(qty, unitCost, discountPercent) +
      Number(saleTax ?? 0) +
      Number(advTax ?? 0) +
      Number(gst ?? 0),
  );
}

/** GR line total from receive qty in the PO line order unit (pc or box). */
export function goodsReceiptLineTotalForDisplay(input: {
  displayQuantity: number;
  receivingUnitCost: number;
  unitsPerPurchaseUnit: number;
  orderUnit?: OrderUnit;
  discountPercent: number;
  saleTax?: number;
  advTax?: number;
  gst?: number;
}): number {
  const orderUnit = input.orderUnit ?? "box";
  const displayUnitCost = displayPurchaseUnitCost(
    input.receivingUnitCost,
    orderUnit,
    input.unitsPerPurchaseUnit,
  );
  const base = lineTotalAfterDiscount(
    round4(input.displayQuantity),
    displayUnitCost,
    input.discountPercent,
  );
  return roundMoney4(
    base +
      Number(input.saleTax ?? 0) +
      Number(input.advTax ?? 0) +
      Number(input.gst ?? 0),
  );
}

/** Net purchase-unit cost after line % and a header discount rate (0–1). */
export function netUnitAfterDiscounts(
  qty: number,
  unitCost: number,
  discountPercent: number,
  headerRate: number,
): number {
  const rate = Number.isFinite(headerRate)
    ? Math.min(Math.max(headerRate, 0), 1)
    : 0;
  const lineNet = lineTotalAfterDiscount(qty, unitCost, discountPercent);
  const afterHeader = roundMoney4(lineNet * (1 - rate));
  if (qty > 0) return roundMoney4(afterHeader / qty);
  const pct = clampDiscountPercent(discountPercent);
  return roundMoney4(unitCost * (1 - pct / 100) * (1 - rate));
}

/**
 * Header charge additions spread into landed unit cost (taxes only).
 * Vendor incentive is a credit — use goodsReceiptCostCredits().
 */
export function goodsReceiptCostCharges(charges: {
  saleTax?: number;
  advTax?: number;
  gst?: number;
  /** @deprecated legacy alias for saleTax */
  tax?: number;
}): number {
  return roundMoney4(
    Number(charges.saleTax ?? charges.tax ?? 0) +
      Number(charges.advTax ?? 0) +
      Number(charges.gst ?? 0),
  );
}

/** Vendor credits that reduce landed unit cost and the bill total. */
export function goodsReceiptCostCredits(credits: {
  incentive?: number;
}): number {
  return roundMoney4(Number(credits.incentive ?? 0));
}

/** Voucher total; shelf rent and incentive reduce payable total. */
export function goodsReceiptGrandTotal(input: {
  subtotal: number;
  discount: number;
  saleTax?: number;
  advTax?: number;
  gst?: number;
  incentive?: number;
  shelfRent?: number;
  returnCredit?: number;
  /** @deprecated legacy */
  tax?: number;
}): number {
  const saleTax = Number(input.saleTax ?? input.tax ?? 0);
  const advTax = Number(input.advTax ?? 0);
  const gst = Number(input.gst ?? 0);
  const incentive = Number(input.incentive ?? 0);
  const shelfRent = Number(input.shelfRent ?? 0);
  const returnCredit = Number(input.returnCredit ?? 0);
  return Math.max(
    0,
    roundMoney4(
      input.subtotal -
        input.discount +
        saleTax +
        advTax +
        gst -
        incentive -
        shelfRent -
        returnCredit,
    ),
  );
}

/**
 * Landed purchase-unit cost: line % first, then header discount, taxes,
 * and vendor incentive spread equally across every received purchase unit.
 * Shelf rent is excluded — bill total only.
 */
export function landedUnitByQuantity(
  qty: number,
  unitCost: number,
  discountPercent: number,
  totalReceivedQty: number,
  headerDiscountAmount: number,
  costCharges: number,
  costCredits = 0,
  lineTaxes = 0,
): number {
  const lineNet = lineTotalAfterDiscount(qty, unitCost, discountPercent);
  const lineWithTaxes = roundMoney4(lineNet + Number(lineTaxes || 0));
  const lineUnit = qty > 0 ? lineWithTaxes / qty : 0;
  const totalQty =
    Number.isFinite(totalReceivedQty) && totalReceivedQty > 0
      ? totalReceivedQty
      : 0;
  const perPiece =
    totalQty > 0
      ? (Number(costCharges || 0) -
          Number(headerDiscountAmount || 0) -
          Number(costCredits || 0)) /
        totalQty
      : 0;
  return Math.max(0, roundMoney4(lineUnit + perPiece));
}

export interface ProductSupplierRow {
  vendorSkuId: string;
  productSkuId: string;
  sku: string;
  variantName: string;
  vendorId: string;
  vendorName: string;
  vendorSkuCode: string | null;
  purchasePrice: number;
  minimumOrderQuantity: number;
  leadTimeDays: number;
  isPreferred: boolean;
  purchaseUnitName: string | null;
  unitsPerPurchaseUnit: number;
}

export interface WarehouseStockRow {
  warehouseId: string;
  warehouseName: string;
  productSkuId: string;
  sku: string;
  variantName: string;
  quantityOnHand: number;
  quantityReserved: number;
  quantityAvailable: number;
  /** POS floor balance for this SKU and warehouse. Omitted when not loaded. */
  floorQuantity?: number;
}

export interface StockMovementRow {
  id: string;
  productSkuId: string;
  sku: string;
  variantName: string;
  warehouseId: string;
  warehouseName: string;
  movementType: InventoryMovementType;
  quantity: number;
  reason: string;
  createdAt: string;
}

export interface WarehouseListItem {
  id: string;
  name: string;
  code: string;
  location: string | null;
  status: EntityStatus;
  deletedAt?: string | null;
}

export interface CreateWarehouseRequest {
  name: string;
  code: string;
  location?: string | null;
  status?: EntityStatus;
}

export type UpdateWarehouseRequest = CreateWarehouseRequest;

export interface PurchaseOrderItemRow {
  id: string;
  productSkuId: string;
  vendorSkuId: string;
  productName: string;
  variantName: string;
  sku: string;
  vendorSkuCode: string | null;
  purchaseUnitId: string | null;
  purchaseUnitName: string | null;
  baseUnitName?: string | null;
  unitsPerPurchaseUnit: number;
  orderUnit?: OrderUnit;
  quantity: number;
  unitCost: number;
  discount: number;
  tax: number;
  lineTotal: number;
  minimumOrderQuantity: number;
}

export interface PurchaseOrderListItem {
  id: string;
  poNumber: string;
  vendorId: string;
  vendorName: string;
  warehouseId: string;
  warehouseName: string;
  status: PurchaseOrderStatus;
  orderDate: string;
  expectedDate: string | null;
  total: number;
  itemCount: number;
}

export interface PurchaseOrderDetail {
  id: string;
  poNumber: string;
  vendorId: string;
  vendorName: string;
  warehouseId: string;
  warehouseName: string;
  status: PurchaseOrderStatus;
  orderDate: string;
  expectedDate: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  otherCharges: number;
  total: number;
  notes: string;
  items: PurchaseOrderItemRow[];
  createdAt: string;
  updatedAt: string;
}

export interface CreatePurchaseOrderItemRequest {
  productSkuId: string;
  vendorSkuId: string;
  quantity: number;
  unitCost: number;
  orderUnit?: OrderUnit;
  discount?: number;
  tax?: number;
}

export interface CreatePurchaseOrderRequest {
  vendorId: string;
  warehouseId: string;
  orderDate?: string;
  expectedDate?: string | null;
  notes?: string;
  discount?: number;
  tax?: number;
  otherCharges?: number;
  items: CreatePurchaseOrderItemRequest[];
  submit?: boolean;
}

export type UpdatePurchaseOrderRequest = CreatePurchaseOrderRequest;

export interface UpdatePurchaseOrderItemPriceRequest {
  unitCost: number;
  sellingPrice: number;
}

export interface PurchaseOrderListQuery {
  search?: string;
  vendorId?: string;
  warehouseId?: string;
  status?: PurchaseOrderStatus;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedPurchaseOrders {
  items: PurchaseOrderListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ReceivingLineDraft {
  purchaseOrderItemId: string;
  productSkuId: string;
  vendorSkuId: string | null;
  productName: string;
  variantName: string;
  sku: string;
  vendorSkuCode: string | null;
  purchaseUnitId: string | null;
  purchaseUnitName: string | null;
  baseUnitName?: string | null;
  unitsPerPurchaseUnit: number;
  orderUnit?: OrderUnit;
  orderedQuantity: number;
  poUnitCost: number;
  /** PO line tax amount — pre-fills receive row sale tax. */
  poItemTax?: number;
  currentVendorPurchasePrice: number | null;
  currentSellingPrice: number;
  gstPercent?: number;
  barcodes: SkuBarcode[];
}

export interface ReceivingDraft {
  purchaseOrderId: string;
  poNumber: string;
  vendorId: string;
  vendorName: string;
  warehouseId: string;
  warehouseName: string;
  status: PurchaseOrderStatus;
  items: ReceivingLineDraft[];
}

export interface CreateGoodsReceiptItemRequest {
  purchaseOrderItemId: string;
  receivedQuantity: number;
  /** Qty in PO line order unit; used for money when present. */
  displayReceiveQuantity?: number;
  bonusQuantity?: number;
  receivingUnitCost: number;
  discountPercent?: number;
  saleTax?: number;
  advTax?: number;
  gst?: number;
}

export interface GoodsReceiptReturnAdjustment {
  vendorReturnItemId: string;
  settlement: VendorReturnSettlement;
}

export interface CreateGoodsReceiptRequest {
  receiptDate?: string;
  voucherNumber?: string | null;
  notes?: string;
  discount?: number;
  saleTax?: number;
  advTax?: number;
  gst?: number;
  incentive?: number;
  shelfRent?: number;
  /** @deprecated use saleTax */
  tax?: number;
  /** @deprecated ignored; always stored as 0 */
  otherCharges?: number;
  /** Cash paid now. Defaults to the grand total. The remainder is vendor credit. */
  amountPaid?: number;
  items: CreateGoodsReceiptItemRequest[];
  returnAdjustments?: GoodsReceiptReturnAdjustment[];
}

export interface GoodsReceiptItemRow {
  id: string;
  purchaseOrderItemId: string | null;
  productSkuId: string;
  vendorSkuId: string | null;
  productName: string;
  variantName: string;
  sku: string;
  vendorSkuCode: string | null;
  purchaseUnitId: string | null;
  purchaseUnitName: string | null;
  unitsPerPurchaseUnit: number;
  orderedQuantity: number;
  receivedQuantity: number;
  bonusQuantity: number;
  poUnitCost: number;
  receivingUnitCost: number;
  discountPercent: number;
  saleTax: number;
  advTax: number;
  gst: number;
  lineTotal: number;
}

export interface GoodsReceiptDetail {
  id: string;
  receiptNumber: string;
  purchaseOrderId: string;
  poNumber: string;
  vendorId: string | null;
  vendorName: string | null;
  warehouseId: string;
  warehouseName: string;
  status: GoodsReceiptStatus;
  receivedAt: string | null;
  voucherNumber: string | null;
  subtotal: number;
  discount: number;
  saleTax: number;
  advTax: number;
  gst: number;
  incentive: number;
  shelfRent: number;
  /** @deprecated use saleTax */
  tax: number;
  /** @deprecated always 0 on new receipts */
  otherCharges: number;
  returnCredit: number;
  total: number;
  /** Cash paid when the receipt was posted. */
  amountPaid: number;
  notes: string;
  items: GoodsReceiptItemRow[];
  createdAt: string;
  updatedAt: string;
}

export interface GoodsReceiptListItem {
  id: string;
  receiptNumber: string;
  purchaseOrderId: string;
  poNumber: string;
  vendorId: string | null;
  vendorName: string | null;
  warehouseId: string;
  warehouseName: string;
  status: GoodsReceiptStatus;
  receivedAt: string | null;
  total: number;
  itemCount: number;
}

export interface GoodsReceiptListQuery {
  search?: string;
  vendorId?: string;
  warehouseId?: string;
  status?: GoodsReceiptStatus;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedGoodsReceipts {
  items: GoodsReceiptListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreateInventoryOutItemRequest {
  productSkuId: string;
  quantity: number;
}

export interface CreateInventoryOutRequest {
  warehouseId: string;
  outDate?: string;
  reference?: string | null;
  notes?: string;
  items: CreateInventoryOutItemRequest[];
}

export interface InventoryOutItemRow {
  id: string;
  productSkuId: string;
  productName: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  quantity: number;
  unitCost: number;
  lineTotal: number;
}

export interface InventoryOutDetail {
  id: string;
  outNumber: string;
  warehouseId: string;
  warehouseName: string;
  outDate: string;
  reference: string | null;
  notes: string;
  status: InventoryOutStatus;
  subtotal: number;
  total: number;
  items: InventoryOutItemRow[];
  createdAt: string;
  updatedAt: string;
}

export interface InventoryOutListItem {
  id: string;
  outNumber: string;
  warehouseId: string;
  warehouseName: string;
  outDate: string;
  reference: string | null;
  status: InventoryOutStatus;
  total: number;
  itemCount: number;
}

export interface InventoryOutListQuery {
  search?: string;
  warehouseId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedInventoryOuts {
  items: InventoryOutListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export const INVENTORY_OUT_RETURN_STATUSES = ["POSTED", "CANCELLED"] as const;
export type InventoryOutReturnStatus =
  (typeof INVENTORY_OUT_RETURN_STATUSES)[number];

export interface CreateInventoryOutReturnItemRequest {
  productSkuId: string;
  quantity: number;
}

export interface CreateInventoryOutReturnRequest {
  warehouseId: string;
  returnDate?: string;
  notes?: string;
  items: CreateInventoryOutReturnItemRequest[];
}

export interface InventoryOutReturnItemRow {
  id: string;
  productSkuId: string;
  productName: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  quantity: number;
  unitCost: number;
  lineTotal: number;
  inventoryOutItemId: string | null;
}

export interface InventoryOutReturnDetail {
  id: string;
  returnNumber: string;
  warehouseId: string;
  warehouseName: string;
  returnDate: string;
  notes: string;
  status: InventoryOutReturnStatus;
  subtotal: number;
  total: number;
  items: InventoryOutReturnItemRow[];
  createdAt: string;
  updatedAt: string;
}

export interface InventoryOutReturnListItem {
  id: string;
  returnNumber: string;
  warehouseId: string;
  warehouseName: string;
  returnDate: string;
  status: InventoryOutReturnStatus;
  total: number;
  itemCount: number;
}

export interface InventoryOutReturnListQuery {
  search?: string;
  warehouseId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedInventoryOutReturns {
  items: InventoryOutReturnListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreateVendorReturnItemRequest {
  productSkuId: string;
  vendorSkuId?: string | null;
  quantity: number;
  unitCost: number;
  reason: VendorReturnReason;
}

export interface CreateVendorReturnRequest {
  vendorId: string;
  warehouseId: string;
  returnDate?: string;
  notes?: string;
  items: CreateVendorReturnItemRequest[];
}

export interface VendorReturnItemRow {
  id: string;
  productSkuId: string;
  vendorSkuId: string | null;
  productName: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  purchaseUnitId: string | null;
  purchaseUnitName: string | null;
  unitsPerPurchaseUnit: number;
  quantity: number;
  unitCost: number;
  lineTotal: number;
  reason: VendorReturnReason;
  settlement: VendorReturnSettlement | null;
  goodsReceiptId: string | null;
}

export interface VendorReturnDetail {
  id: string;
  returnNumber: string;
  vendorId: string;
  vendorName: string;
  warehouseId: string;
  warehouseName: string;
  returnDate: string;
  notes: string;
  status: VendorReturnStatus;
  subtotal: number;
  total: number;
  items: VendorReturnItemRow[];
  createdAt: string;
  updatedAt: string;
}

export interface VendorReturnListItem {
  id: string;
  returnNumber: string;
  vendorId: string;
  vendorName: string;
  warehouseId: string;
  warehouseName: string;
  returnDate: string;
  status: VendorReturnStatus;
  total: number;
  itemCount: number;
}

export interface VendorReturnListQuery {
  search?: string;
  vendorId?: string;
  warehouseId?: string;
  status?: VendorReturnStatus;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedVendorReturns {
  items: VendorReturnListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PendingVendorReturnLine {
  vendorReturnItemId: string;
  vendorReturnId: string;
  returnNumber: string;
  productSkuId: string;
  vendorSkuId: string | null;
  productName: string;
  variantName: string;
  sku: string;
  reason: VendorReturnReason;
  quantity: number;
  unitCost: number;
  lineTotal: number;
  purchaseUnitName: string | null;
  unitsPerPurchaseUnit: number;
}

export interface InventoryMovementListItem {
  id: string;
  productSkuId: string;
  sku: string;
  variantName: string;
  productId?: string;
  productName?: string;
  warehouseId: string;
  warehouseName: string;
  movementType: InventoryMovementType;
  quantity: number;
  referenceType: string | null;
  referenceId: string | null;
  vendorId?: string | null;
  vendorName?: string | null;
  reason: string;
  createdAt: string;
}

export type InventoryInOutDirection = "both" | "in" | "out";

export interface InventoryInOutReportClientFilters {
  direction: InventoryInOutDirection;
  productSkuIds: string[];
  productIds: string[];
  vendorIds: string[];
  warehouseId: string;
  qtyMin: string;
  qtyMax: string;
}

export interface InventoryMovementListQuery {
  productSkuId?: string;
  warehouseId?: string;
  since?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedInventoryMovements {
  items: InventoryMovementListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface InventoryInOutReportQuery {
  dateFrom: string;
  dateTo: string;
}

export interface InventoryInOutReportBucket {
  items: InventoryMovementListItem[];
  quantityTotal: number;
  lineCount: number;
}

export interface InventoryInOutReportDay {
  date: string;
  inboundQty: number;
  outboundQty: number;
}

export interface InventoryInOutReport {
  dateFrom: string;
  dateTo: string;
  inbound: InventoryInOutReportBucket;
  outbound: InventoryInOutReportBucket;
  byDay: InventoryInOutReportDay[];
}

export const MASTER_DATA_IMPORT_FILES = [
  "01_units.csv",
  "02_brands.csv",
  "03_categories.csv",
  "04_warehouses.csv",
  "05_vendor_groups.csv",
  "06_products.csv",
  "07_product_skus.csv",
  "08_vendors.csv",
  "09_vendor_skus.csv",
  "10_product_sku_barcodes.csv",
] as const;

export type MasterDataImportFile = (typeof MASTER_DATA_IMPORT_FILES)[number];

/** Canonical header row for 07_product_skus.csv (keep in sync with docs template). */
export const MASTER_DATA_07_PRODUCT_SKU_HEADERS = [
  "product_import_key",
  "sku",
  "barcode",
  "barcode_quantity_multiplier",
  "variant_name",
  "size_value",
  "size_unit",
  "base_unit_abbreviation",
  "purchase_unit_abbreviation",
  "units_per_purchase_unit",
  "cost_price",
  "selling_price",
  "selling_price_per_purchase_unit",
  "gst_percent",
  "hs_code",
  "reorder_level",
  "minimum_stock_level",
  "maximum_stock_level",
  "track_inventory",
  "status",
  "sale_type",
] as const;

/** 07 template with hs_code, before sale_type. */
export const PRIOR_MASTER_DATA_07_PRODUCT_SKU_HEADERS = [
  "product_import_key",
  "sku",
  "barcode",
  "barcode_quantity_multiplier",
  "variant_name",
  "size_value",
  "size_unit",
  "base_unit_abbreviation",
  "purchase_unit_abbreviation",
  "units_per_purchase_unit",
  "cost_price",
  "selling_price",
  "selling_price_per_purchase_unit",
  "gst_percent",
  "hs_code",
  "reorder_level",
  "minimum_stock_level",
  "maximum_stock_level",
  "track_inventory",
  "status",
] as const;

/** 07 template after GST, before hs_code. */
export const PREVIOUS_MASTER_DATA_07_PRODUCT_SKU_HEADERS = [
  "product_import_key",
  "sku",
  "barcode",
  "barcode_quantity_multiplier",
  "variant_name",
  "size_value",
  "size_unit",
  "base_unit_abbreviation",
  "purchase_unit_abbreviation",
  "units_per_purchase_unit",
  "cost_price",
  "selling_price",
  "selling_price_per_purchase_unit",
  "gst_percent",
  "reorder_level",
  "minimum_stock_level",
  "maximum_stock_level",
  "track_inventory",
  "status",
] as const;

/** Legacy 07 template before barcode_quantity_multiplier and gst_percent. */
export const LEGACY_MASTER_DATA_07_PRODUCT_SKU_HEADERS = [
  "product_import_key",
  "sku",
  "barcode",
  "variant_name",
  "size_value",
  "size_unit",
  "base_unit_abbreviation",
  "purchase_unit_abbreviation",
  "units_per_purchase_unit",
  "cost_price",
  "selling_price",
  "selling_price_per_purchase_unit",
  "reorder_level",
  "minimum_stock_level",
  "maximum_stock_level",
  "track_inventory",
  "status",
] as const;

export type MasterData07ProductSkuColumn =
  (typeof MASTER_DATA_07_PRODUCT_SKU_HEADERS)[number];

export function formatMasterDataHeaderMismatchMessage(input: {
  file: MasterDataImportFile;
  actualColumnCount: number;
  expectedHeaders: readonly string[];
}): string {
  const expectedLen = input.expectedHeaders.length;
  let message = `Headers must exactly match: ${input.expectedHeaders.join(",")}. Got ${input.actualColumnCount} columns, expected ${expectedLen}.`;
  if (input.file !== "07_product_skus.csv") return message;

  const currentLen = MASTER_DATA_07_PRODUCT_SKU_HEADERS.length;
  const previousLen = PREVIOUS_MASTER_DATA_07_PRODUCT_SKU_HEADERS.length;
  const legacyLen = LEGACY_MASTER_DATA_07_PRODUCT_SKU_HEADERS.length;
  if (
    input.actualColumnCount === currentLen &&
    (expectedLen === legacyLen || expectedLen === previousLen)
  ) {
    message +=
      " Restart or redeploy the API — this server uses an older 07_product_skus template.";
  } else if (
    (input.actualColumnCount === legacyLen ||
      input.actualColumnCount === previousLen) &&
    expectedLen === currentLen
  ) {
    message +=
      " Use the current template (includes hs_code and sale_type) or an older 17-, 19-, or 20-column file.";
  }
  return message;
}

export interface MasterDataImportError {
  file: MasterDataImportFile | "archive";
  line: number | null;
  column: string | null;
  message: string;
}

export interface MasterDataImportFileResult {
  file: MasterDataImportFile;
  rows: number;
  created: number;
  updated: number;
}

export interface MasterDataImportResult {
  ok: true;
  files: MasterDataImportFileResult[];
  totalRows: number;
  totalCreated: number;
  totalUpdated: number;
}

export interface MasterDataImportFailure {
  ok: false;
  errors: MasterDataImportError[];
}
