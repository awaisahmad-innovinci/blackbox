import type {
  EntityStatus,
  GoodsReceiptDetail,
  GoodsReceiptStatus,
  InventoryMovementType,
  InventoryOutDetail,
  InventoryOutReturnDetail,
  InventoryOutReturnStatus,
  InventoryOutStatus,
  InventoryInOutReport,
  InventoryMovementListItem,
  PaymentTerms,
  ProductDetail,
  ProductSkuDetail,
  ProductSupplierRow,
  ProductType,
  PurchaseOrderDetail,
  PurchaseOrderItemRow,
  PurchaseOrderStatus,
  ReceivingDraft,
  ReceivingLineDraft,
  SkuBarcodeLookupResult,
  SkuBarcode,
  SkuDetail,
  SkuSearchResult,
  SkuSupplier,
  StockMovementRow,
  SaleDetail,
  SalePaymentMethod,
  SaleReturnDetail,
  SaleStatus,
  ReturnableSaleLine,
  VendorContact,
  VendorContactType,
  VendorDetail,
  VendorReturnDetail,
  VendorReturnReason,
  VendorReturnSettlement,
  VendorReturnStatus,
  VendorSku,
  WarehouseStockRow,
} from "@blackbox/shared";
import {
  asFbrInvoiceStatus,
  businessDateIso,
  DEMO_STORE_TENANT_ID,
  escapeLike,
} from "@blackbox/shared";
import { getLocalDb } from "./index";
import {
  findBarcodeMatchLocal,
  findSkuIdByBarcodeLocal,
  listSkuBarcodesLocal,
} from "./sku-barcodes-local";
import { getInventoryOutBalanceQtyLocal } from "./inventory-out-balance-local";
import { getDraftSaleReservedQtyLocal } from "./sales-local";

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function numOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export type ProductProfileLocal = {
  product: ProductDetail;
  skus: ProductSkuDetail[];
  suppliers: ProductSupplierRow[];
  inventory: WarehouseStockRow[];
  movements: StockMovementRow[];
};

export type VendorProfileLocal = {
  vendor: VendorDetail;
  skus: VendorSku[];
};

export type SkuProfileLocal = {
  sku: SkuDetail;
  suppliers: SkuSupplier[];
  inventory: WarehouseStockRow[];
};

export function getProductLocal(id: string): ProductDetail | null {
  const db = getLocalDb();
  const row = db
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
         coalesce(p.description, '') as description,
         p.image_path as imagePath,
         p.status,
         p.deleted_at as deletedAt,
         p.created_at as createdAt,
         p.updated_at as updatedAt,
         coalesce((
           select sum(st.quantity_on_hand)
           from inventory_stock st
           inner join product_skus s on s.id = st.product_sku_id
           where s.product_id = p.id and st.tenant_id = p.tenant_id
         ), 0) as totalOnHand,
         coalesce((
           select sum(st.quantity_reserved)
           from inventory_stock st
           inner join product_skus s on s.id = st.product_sku_id
           where s.product_id = p.id and st.tenant_id = p.tenant_id
         ), 0) as totalReserved,
         coalesce((
           select sum(st.quantity_available)
           from inventory_stock st
           inner join product_skus s on s.id = st.product_sku_id
           where s.product_id = p.id and st.tenant_id = p.tenant_id
         ), 0) as totalAvailable
       from products p
       left join brands b on b.id = p.brand_id
       left join categories c on c.id = p.category_id
       where p.id = ? and p.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as
    | {
        id: string;
        name: string;
        productCode: string;
        brandId: string | null;
        brandName: string | null;
        categoryId: string | null;
        categoryName: string | null;
        productType: string;
        description: string;
        imagePath: string | null;
        status: string;
        deletedAt: string | null;
        createdAt: string;
        updatedAt: string;
        totalOnHand: number;
        totalReserved: number;
        totalAvailable: number;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    productCode: row.productCode,
    brandId: row.brandId,
    brandName: row.brandName,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    productType: row.productType as ProductType,
    description: row.description,
    imagePath: row.imagePath,
    status: row.status as EntityStatus,
    deletedAt: row.deletedAt,
    totalOnHand: num(row.totalOnHand),
    totalReserved: num(row.totalReserved),
    totalAvailable: num(row.totalAvailable),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listProductSkusLocal(productId: string): ProductSkuDetail[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select
         s.id,
         s.product_id as productId,
         s.variant_name as variantName,
         s.sku,
         s.barcode,
         s.size_value as sizeValue,
         s.size_unit as sizeUnit,
         s.base_unit_id as baseUnitId,
         bu.name as baseUnitName,
         s.purchase_unit_id as purchaseUnitId,
         pu.name as purchaseUnitName,
         s.units_per_purchase_unit as unitsPerPurchaseUnit,
         s.cost_price as costPrice,
         coalesce(s.gst_percent, 0) as gstPercent,
         s.hs_code as hsCode,
         coalesce(s.sale_type, 'Goods at standard rate (default)') as saleType,
         s.selling_price as sellingPrice,
         s.selling_price_per_purchase_unit as sellingPricePerPurchaseUnit,
         coalesce(s.sale_discount_percent, 0) as saleDiscountPercent,
         s.reorder_level as reorderLevel,
         s.minimum_stock_level as minimumStockLevel,
         s.maximum_stock_level as maximumStockLevel,
         s.track_inventory as trackInventory,
         s.status,
         s.deleted_at as deletedAt
       from product_skus s
       left join units bu on bu.id = s.base_unit_id
       left join units pu on pu.id = s.purchase_unit_id
       where s.product_id = ? and s.tenant_id = ?
       order by (s.deleted_at is not null), s.sku collate nocase`,
    )
    .all(productId, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;
  return rows.map(mapProductSkuRow);
}

export function listSkuCodesLocal(): string[] {
  const db = getLocalDb();
  const rows = db
    .prepare(`select sku from product_skus where tenant_id = ?`)
    .all(DEMO_STORE_TENANT_ID) as Array<{ sku: string }>;
  return rows.map((row) => String(row.sku));
}

function mapProductSkuRow(r: Record<string, unknown>): ProductSkuDetail {
  return {
    id: String(r.id),
    productId: String(r.productId),
    variantName: String(r.variantName ?? ""),
    sku: String(r.sku),
    barcode: (r.barcode as string | null) ?? null,
    sizeValue: (r.sizeValue as string | null) ?? null,
    sizeUnit: (r.sizeUnit as string | null) ?? null,
    baseUnitId: (r.baseUnitId as string | null) ?? null,
    baseUnitName: (r.baseUnitName as string | null) ?? null,
    purchaseUnitId: (r.purchaseUnitId as string | null) ?? null,
    purchaseUnitName: (r.purchaseUnitName as string | null) ?? null,
    unitsPerPurchaseUnit: num(r.unitsPerPurchaseUnit, 1),
    costPrice: num(r.costPrice),
    gstPercent: num(r.gstPercent),
    hsCode: (r.hsCode as string | null) ?? null,
    saleType: String(r.saleType ?? "Goods at standard rate (default)"),
    sellingPrice: num(r.sellingPrice),
    sellingPricePerPurchaseUnit: numOrNull(r.sellingPricePerPurchaseUnit),
    saleDiscountPercent: num(r.saleDiscountPercent),
    reorderLevel: num(r.reorderLevel),
    minimumStockLevel: num(r.minimumStockLevel),
    maximumStockLevel: numOrNull(r.maximumStockLevel),
    trackInventory: Boolean(r.trackInventory),
    status: r.status as EntityStatus,
    deletedAt: (r.deletedAt as string | null) ?? null,
  };
}

export function listProductSuppliersLocal(
  productId: string,
): ProductSupplierRow[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select
         vs.id as vendorSkuId,
         vs.product_sku_id as productSkuId,
         s.sku,
         s.variant_name as variantName,
         vs.vendor_id as vendorId,
         v.name as vendorName,
         vs.vendor_sku_code as vendorSkuCode,
         vs.purchase_price as purchasePrice,
         vs.minimum_order_quantity as minimumOrderQuantity,
         vs.lead_time_days as leadTimeDays,
         vs.is_preferred as isPreferred,
         pu.name as purchaseUnitName,
         vs.units_per_purchase_unit as unitsPerPurchaseUnit
       from vendor_skus vs
       inner join product_skus s on s.id = vs.product_sku_id
       inner join vendors v on v.id = vs.vendor_id
       left join units pu on pu.id = vs.purchase_unit_id
       where s.product_id = ? and vs.tenant_id = ? and vs.status = 'active'
       order by v.name collate nocase, s.sku collate nocase`,
    )
    .all(productId, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    vendorSkuId: String(r.vendorSkuId),
    productSkuId: String(r.productSkuId),
    sku: String(r.sku),
    variantName: String(r.variantName ?? ""),
    vendorId: String(r.vendorId),
    vendorName: String(r.vendorName),
    vendorSkuCode: (r.vendorSkuCode as string | null) ?? null,
    purchasePrice: num(r.purchasePrice),
    minimumOrderQuantity: num(r.minimumOrderQuantity),
    leadTimeDays: num(r.leadTimeDays),
    isPreferred: Boolean(r.isPreferred),
    purchaseUnitName: (r.purchaseUnitName as string | null) ?? null,
    unitsPerPurchaseUnit: num(r.unitsPerPurchaseUnit),
  }));
}

export function listProductInventoryLocal(
  productId: string,
): WarehouseStockRow[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select
         keys.warehouse_id as warehouseId,
         w.name as warehouseName,
         keys.product_sku_id as productSkuId,
         s.sku,
         s.variant_name as variantName,
         coalesce(st.quantity_on_hand, 0) as quantityOnHand,
         coalesce(st.quantity_reserved, 0) as quantityReserved,
         coalesce(st.quantity_available, 0) as quantityAvailable,
         coalesce(out.quantity, 0) as floorQuantity
       from (
         select st.warehouse_id, st.product_sku_id
         from inventory_stock st
         inner join product_skus s on s.id = st.product_sku_id
         where s.product_id = @productId and st.tenant_id = @tenantId
         union
         select out.warehouse_id, out.product_sku_id
         from inventory_out_items out
         inner join product_skus s on s.id = out.product_sku_id
         where s.product_id = @productId
           and out.tenant_id = @tenantId
           and out.quantity != 0
       ) keys
       inner join product_skus s on s.id = keys.product_sku_id
       inner join warehouses w on w.id = keys.warehouse_id
       left join inventory_stock st
         on st.tenant_id = @tenantId
        and st.warehouse_id = keys.warehouse_id
        and st.product_sku_id = keys.product_sku_id
       left join inventory_out_items out
         on out.tenant_id = @tenantId
        and out.warehouse_id = keys.warehouse_id
        and out.product_sku_id = keys.product_sku_id
       order by w.name collate nocase, s.sku collate nocase`,
    )
    .all({
      productId,
      tenantId: DEMO_STORE_TENANT_ID,
    }) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    warehouseId: String(r.warehouseId),
    warehouseName: String(r.warehouseName),
    productSkuId: String(r.productSkuId),
    sku: String(r.sku),
    variantName: String(r.variantName ?? ""),
    quantityOnHand: num(r.quantityOnHand),
    quantityReserved: num(r.quantityReserved),
    quantityAvailable: num(r.quantityAvailable),
    floorQuantity: num(r.floorQuantity),
  }));
}

export function listProductMovementsLocal(
  productId: string,
  limit = 50,
): StockMovementRow[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select
         m.id,
         m.product_sku_id as productSkuId,
         s.sku,
         s.variant_name as variantName,
         m.warehouse_id as warehouseId,
         w.name as warehouseName,
         m.movement_type as movementType,
         m.quantity,
         m.reason,
         m.created_at as createdAt
       from inventory_movements m
       inner join product_skus s on s.id = m.product_sku_id
       inner join warehouses w on w.id = m.warehouse_id
       where s.product_id = ? and m.tenant_id = ?
       order by m.created_at desc
       limit ?`,
    )
    .all(productId, DEMO_STORE_TENANT_ID, Math.min(limit, 100)) as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: String(r.id),
    productSkuId: String(r.productSkuId),
    sku: String(r.sku),
    variantName: String(r.variantName ?? ""),
    warehouseId: String(r.warehouseId),
    warehouseName: String(r.warehouseName),
    movementType: r.movementType as InventoryMovementType,
    quantity: num(r.quantity),
    reason: String(r.reason ?? ""),
    createdAt: String(r.createdAt),
  }));
}

export function getProductProfileLocal(id: string): ProductProfileLocal | null {
  const product = getProductLocal(id);
  if (!product) return null;
  return {
    product,
    skus: listProductSkusLocal(id),
    suppliers: listProductSuppliersLocal(id),
    inventory: listProductInventoryLocal(id),
    movements: listProductMovementsLocal(id),
  };
}

export function getVendorLocal(id: string): VendorDetail | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         v.id,
         v.name,
         v.vendor_code as vendorCode,
         v.group_id as groupId,
         g.name as groupName,
         v.status,
         v.deleted_at as deletedAt,
         v.address,
         v.city,
         v.state,
         v.country,
         v.postal_code as postalCode,
         v.sales_target as salesTarget,
         v.credit_limit as creditLimit,
         v.payment_terms as paymentTerms,
         v.tax_number as taxNumber,
         coalesce(v.notes, '') as notes,
         v.created_at as createdAt,
         v.updated_at as updatedAt
       from vendors v
       left join vendor_groups g on g.id = v.group_id
       where v.id = ? and v.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as
    | {
        id: string;
        name: string;
        vendorCode: string;
        groupId: string | null;
        groupName: string | null;
        status: string;
        deletedAt: string | null;
        address: string | null;
        city: string | null;
        state: string | null;
        country: string | null;
        postalCode: string | null;
        salesTarget: number | null;
        creditLimit: number | null;
        paymentTerms: string | null;
        taxNumber: string | null;
        notes: string;
        createdAt: string;
        updatedAt: string;
      }
    | undefined;
  if (!row) return null;

  const contacts = db
    .prepare(
      `select id, contact_type as contactType, name, phone, email
       from vendor_contacts
       where vendor_id = ? and tenant_id = ?
       order by contact_type`,
    )
    .all(id, DEMO_STORE_TENANT_ID) as Array<{
    id: string;
    contactType: string;
    name: string | null;
    phone: string | null;
    email: string | null;
  }>;

  return {
    id: row.id,
    name: row.name,
    vendorCode: row.vendorCode,
    groupId: row.groupId,
    groupName: row.groupName,
    status: row.status as EntityStatus,
    deletedAt: row.deletedAt,
    address: row.address,
    city: row.city,
    state: row.state,
    country: row.country,
    postalCode: row.postalCode,
    salesTarget: numOrNull(row.salesTarget),
    creditLimit: numOrNull(row.creditLimit),
    paymentTerms: (row.paymentTerms as PaymentTerms | null) ?? null,
    taxNumber: row.taxNumber,
    notes: row.notes,
    contacts: contacts.map(
      (c): VendorContact => ({
        id: c.id,
        contactType: c.contactType as VendorContactType,
        name: c.name,
        phone: c.phone,
        email: c.email,
      }),
    ),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listVendorSkusLocal(
  vendorId: string,
  options?: { q?: string; warehouseId?: string; activeOnly?: boolean },
): VendorSku[] {
  const db = getLocalDb();
  const q = escapeLike(options?.q?.trim().toLowerCase() ?? "");
  const warehouseId = options?.warehouseId ?? "";
  const activeOnly = Boolean(options?.activeOnly);
  const rows = db
    .prepare(
      `select
         vs.id,
         vs.vendor_id as vendorId,
         vs.product_sku_id as productSkuId,
         vs.vendor_sku_code as vendorSkuCode,
         vs.purchase_price as purchasePrice,
         vs.purchase_unit_id as purchaseUnitId,
         pu.name as purchaseUnitName,
         pu.abbreviation as purchaseUnitAbbreviation,
         vs.units_per_purchase_unit as unitsPerPurchaseUnit,
         vs.minimum_order_quantity as minimumOrderQuantity,
         vs.lead_time_days as leadTimeDays,
         vs.is_preferred as isPreferred,
         vs.status,
         coalesce(vs.notes, '') as notes,
         p.name as productName,
         s.variant_name as variantName,
         s.sku,
         s.barcode,
         bu.name as baseUnitName,
         st.quantity_available as quantityAvailable
       from vendor_skus vs
       inner join product_skus s on s.id = vs.product_sku_id
       inner join products p on p.id = s.product_id
       left join units pu on pu.id = vs.purchase_unit_id
       left join units bu on bu.id = s.base_unit_id
       left join inventory_stock st
         on st.product_sku_id = vs.product_sku_id
        and st.warehouse_id = @warehouseId
        and st.tenant_id = vs.tenant_id
        and @warehouseId != ''
       where vs.vendor_id = @vendorId
         and vs.tenant_id = @tenantId
         and (@activeOnly = 0 or vs.status = 'active')
         and (@activeOnly = 0 or s.status = 'active')
         and (
           @q = ''
           or lower(p.name) like '%' || @q || '%' escape '\\'
           or lower(s.variant_name) like '%' || @q || '%' escape '\\'
           or lower(s.sku) like '%' || @q || '%' escape '\\'
           or lower(coalesce(s.barcode, '')) like '%' || @q || '%' escape '\\'
           or lower(coalesce(vs.vendor_sku_code, '')) like '%' || @q || '%' escape '\\'
           or exists (
             select 1 from product_sku_barcodes b
             where b.product_sku_id = s.id
               and b.tenant_id = s.tenant_id
               and b.status = 'active'
               and lower(b.barcode) like '%' || @q || '%' escape '\\'
           )
         )
       order by p.name collate nocase, s.sku collate nocase`,
    )
    .all({
      vendorId,
      tenantId: DEMO_STORE_TENANT_ID,
      warehouseId,
      activeOnly: activeOnly ? 1 : 0,
      q,
    }) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    vendorId: String(r.vendorId),
    productSkuId: String(r.productSkuId),
    vendorSkuCode: (r.vendorSkuCode as string | null) ?? null,
    purchasePrice: num(r.purchasePrice),
    purchaseUnitId: (r.purchaseUnitId as string | null) ?? null,
    purchaseUnitName: (r.purchaseUnitName as string | null) ?? null,
    purchaseUnitAbbreviation:
      (r.purchaseUnitAbbreviation as string | null) ?? null,
    baseUnitName: (r.baseUnitName as string | null) ?? null,
    unitsPerPurchaseUnit: num(r.unitsPerPurchaseUnit, 1),
    minimumOrderQuantity: num(r.minimumOrderQuantity),
    leadTimeDays: num(r.leadTimeDays),
    isPreferred: Boolean(r.isPreferred),
    status: r.status as EntityStatus,
    notes: String(r.notes ?? ""),
    productName: String(r.productName ?? ""),
    variantName: String(r.variantName ?? ""),
    sku: String(r.sku),
    barcode: (r.barcode as string | null) ?? null,
    ...(warehouseId
      ? { quantityAvailable: num(r.quantityAvailable) }
      : {}),
  }));
}

export function getVendorProfileLocal(id: string): VendorProfileLocal | null {
  const vendor = getVendorLocal(id);
  if (!vendor) return null;
  return { vendor, skus: listVendorSkusLocal(id) };
}

export function getVendorSkuLocal(id: string): VendorSku | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         vs.id,
         vs.vendor_id as vendorId,
         vs.product_sku_id as productSkuId,
         vs.vendor_sku_code as vendorSkuCode,
         vs.purchase_price as purchasePrice,
         vs.purchase_unit_id as purchaseUnitId,
         pu.name as purchaseUnitName,
         vs.units_per_purchase_unit as unitsPerPurchaseUnit,
         vs.minimum_order_quantity as minimumOrderQuantity,
         vs.lead_time_days as leadTimeDays,
         vs.is_preferred as isPreferred,
         vs.status,
         coalesce(vs.notes, '') as notes,
         p.name as productName,
         s.variant_name as variantName,
         s.sku,
         s.barcode
       from vendor_skus vs
       inner join product_skus s on s.id = vs.product_sku_id
       inner join products p on p.id = s.product_id
       left join units pu on pu.id = vs.purchase_unit_id
       where vs.id = ? and vs.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    vendorId: String(row.vendorId),
    productSkuId: String(row.productSkuId),
    vendorSkuCode: (row.vendorSkuCode as string | null) ?? null,
    purchasePrice: num(row.purchasePrice),
    purchaseUnitId: (row.purchaseUnitId as string | null) ?? null,
    purchaseUnitName: (row.purchaseUnitName as string | null) ?? null,
    unitsPerPurchaseUnit: num(row.unitsPerPurchaseUnit, 1),
    minimumOrderQuantity: num(row.minimumOrderQuantity),
    leadTimeDays: num(row.leadTimeDays),
    isPreferred: Boolean(row.isPreferred),
    status: row.status as EntityStatus,
    notes: String(row.notes ?? ""),
    productName: String(row.productName ?? ""),
    variantName: String(row.variantName ?? ""),
    sku: String(row.sku),
    barcode: (row.barcode as string | null) ?? null,
  };
}

export function getSkuLocal(id: string): SkuDetail | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         s.id,
         s.product_id as productId,
         p.name as productName,
         coalesce(p.product_code, '') as productCode,
         s.variant_name as variantName,
         s.sku,
         s.barcode,
         s.size_value as sizeValue,
         s.size_unit as sizeUnit,
         s.base_unit_id as baseUnitId,
         bu.name as baseUnitName,
         s.purchase_unit_id as purchaseUnitId,
         pu.name as purchaseUnitName,
         s.units_per_purchase_unit as unitsPerPurchaseUnit,
         s.cost_price as costPrice,
         coalesce(s.gst_percent, 0) as gstPercent,
         s.hs_code as hsCode,
         s.selling_price as sellingPrice,
         s.selling_price_per_purchase_unit as sellingPricePerPurchaseUnit,
         coalesce(s.sale_discount_percent, 0) as saleDiscountPercent,
         s.reorder_level as reorderLevel,
         s.minimum_stock_level as minimumStockLevel,
         s.maximum_stock_level as maximumStockLevel,
         s.track_inventory as trackInventory,
         s.status,
         s.deleted_at as deletedAt
       from product_skus s
       inner join products p on p.id = s.product_id
       left join units bu on bu.id = s.base_unit_id
       left join units pu on pu.id = s.purchase_unit_id
       where s.id = ? and s.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as Record<string, unknown> | undefined;
  if (!row) return null;
  const barcodes = listSkuBarcodesLocal(id);
  return {
    id: String(row.id),
    productId: String(row.productId),
    productName: String(row.productName ?? ""),
    productCode: String(row.productCode ?? ""),
    variantName: String(row.variantName ?? ""),
    sku: String(row.sku),
    barcode: (row.barcode as string | null) ?? null,
    barcodes,
    sizeValue: (row.sizeValue as string | null) ?? null,
    sizeUnit: (row.sizeUnit as string | null) ?? null,
    baseUnitId: (row.baseUnitId as string | null) ?? null,
    baseUnitName: (row.baseUnitName as string | null) ?? null,
    purchaseUnitId: (row.purchaseUnitId as string | null) ?? null,
    purchaseUnitName: (row.purchaseUnitName as string | null) ?? null,
    unitsPerPurchaseUnit: num(row.unitsPerPurchaseUnit, 1),
    costPrice: num(row.costPrice),
    gstPercent: num(row.gstPercent),
    hsCode: (row.hsCode as string | null) ?? null,
    sellingPrice: num(row.sellingPrice),
    sellingPricePerPurchaseUnit: numOrNull(row.sellingPricePerPurchaseUnit),
    saleDiscountPercent: num(row.saleDiscountPercent),
    reorderLevel: num(row.reorderLevel),
    minimumStockLevel: num(row.minimumStockLevel),
    maximumStockLevel: numOrNull(row.maximumStockLevel),
    trackInventory: Boolean(row.trackInventory),
    status: row.status as EntityStatus,
    deletedAt: (row.deletedAt as string | null) ?? null,
  };
}

export function listSkuSuppliersLocal(skuId: string): SkuSupplier[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select
         vs.id as vendorSkuId,
         vs.vendor_id as vendorId,
         v.name as vendorName,
         v.vendor_code as vendorCode,
         vs.purchase_price as purchasePrice,
         vs.minimum_order_quantity as minimumOrderQuantity,
         vs.lead_time_days as leadTimeDays,
         vs.is_preferred as isPreferred,
         pu.name as purchaseUnitName,
         vs.units_per_purchase_unit as unitsPerPurchaseUnit
       from vendor_skus vs
       inner join vendors v on v.id = vs.vendor_id
       left join units pu on pu.id = vs.purchase_unit_id
       where vs.product_sku_id = ? and vs.tenant_id = ? and vs.status = 'active'
       order by v.name collate nocase`,
    )
    .all(skuId, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    vendorSkuId: String(r.vendorSkuId),
    vendorId: String(r.vendorId),
    vendorName: String(r.vendorName),
    vendorCode: String(r.vendorCode),
    purchasePrice: num(r.purchasePrice),
    minimumOrderQuantity: num(r.minimumOrderQuantity),
    leadTimeDays: num(r.leadTimeDays),
    isPreferred: Boolean(r.isPreferred),
    purchaseUnitName: (r.purchaseUnitName as string | null) ?? null,
    unitsPerPurchaseUnit: num(r.unitsPerPurchaseUnit),
  }));
}

export function listSkuInventoryLocal(skuId: string): WarehouseStockRow[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select
         keys.warehouse_id as warehouseId,
         w.name as warehouseName,
         keys.product_sku_id as productSkuId,
         s.sku,
         s.variant_name as variantName,
         coalesce(st.quantity_on_hand, 0) as quantityOnHand,
         coalesce(st.quantity_reserved, 0) as quantityReserved,
         coalesce(st.quantity_available, 0) as quantityAvailable,
         coalesce(out.quantity, 0) as floorQuantity
       from (
         select st.warehouse_id, st.product_sku_id
         from inventory_stock st
         where st.product_sku_id = @skuId and st.tenant_id = @tenantId
         union
         select out.warehouse_id, out.product_sku_id
         from inventory_out_items out
         where out.product_sku_id = @skuId
           and out.tenant_id = @tenantId
           and out.quantity != 0
       ) keys
       inner join product_skus s on s.id = keys.product_sku_id
       inner join warehouses w on w.id = keys.warehouse_id
       left join inventory_stock st
         on st.tenant_id = @tenantId
        and st.warehouse_id = keys.warehouse_id
        and st.product_sku_id = keys.product_sku_id
       left join inventory_out_items out
         on out.tenant_id = @tenantId
        and out.warehouse_id = keys.warehouse_id
        and out.product_sku_id = keys.product_sku_id
       order by w.name collate nocase`,
    )
    .all({
      skuId,
      tenantId: DEMO_STORE_TENANT_ID,
    }) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    warehouseId: String(r.warehouseId),
    warehouseName: String(r.warehouseName),
    productSkuId: String(r.productSkuId),
    sku: String(r.sku),
    variantName: String(r.variantName ?? ""),
    quantityOnHand: num(r.quantityOnHand),
    quantityReserved: num(r.quantityReserved),
    quantityAvailable: num(r.quantityAvailable),
    floorQuantity: num(r.floorQuantity),
  }));
}

export function getSkuProfileLocal(id: string): SkuProfileLocal | null {
  const sku = getSkuLocal(id);
  if (!sku) return null;
  return {
    sku,
    suppliers: listSkuSuppliersLocal(id),
    inventory: listSkuInventoryLocal(id),
  };
}

function mapSkuSearchRow(
  r: Record<string, unknown>,
  warehouseId?: string,
): SkuSearchResult {
  return {
    id: String(r.id),
    productId: String(r.productId),
    productName: String(r.productName ?? ""),
    variantName: String(r.variantName ?? ""),
    sizeValue: (r.sizeValue as string | null) ?? null,
    sizeUnit: (r.sizeUnit as string | null) ?? null,
    sku: String(r.sku),
    barcode: (r.barcode as string | null) ?? null,
    ...(r.saleDiscountPercent != null
      ? { saleDiscountPercent: num(r.saleDiscountPercent) }
      : {}),
    ...(r.gstPercent != null ? { gstPercent: num(r.gstPercent) } : {}),
    ...(r.hsCode != null && String(r.hsCode).trim() !== ""
      ? { hsCode: String(r.hsCode) }
      : {}),
    ...(r.sellingPrice != null ? { sellingPrice: num(r.sellingPrice) } : {}),
    ...(r.sellingPricePerPurchaseUnit !== undefined
      ? { sellingPricePerPurchaseUnit: numOrNull(r.sellingPricePerPurchaseUnit) }
      : {}),
    ...(r.unitsPerPurchaseUnit != null
      ? { unitsPerPurchaseUnit: num(r.unitsPerPurchaseUnit, 1) }
      : {}),
    ...(warehouseId
      ? {
          quantityAvailable: num(r.quantityAvailable),
          costPrice: num(r.costPrice),
        }
      : {}),
  };
}

export function searchSkusLocal(
  q?: string,
  warehouseId?: string,
): SkuSearchResult[] {
  const db = getLocalDb();
  const query = escapeLike(q?.trim().toLowerCase() ?? "");
  const warehouse = warehouseId ?? "";
  const rows = db
    .prepare(
      `select
         s.id,
         s.product_id as productId,
         p.name as productName,
         s.variant_name as variantName,
         s.size_value as sizeValue,
         s.size_unit as sizeUnit,
         s.sku,
         s.barcode,
         s.cost_price as costPrice,
         coalesce(s.gst_percent, 0) as gstPercent,
         coalesce(s.sale_discount_percent, 0) as saleDiscountPercent,
         s.hs_code as hsCode,
         s.selling_price as sellingPrice,
         s.selling_price_per_purchase_unit as sellingPricePerPurchaseUnit,
         s.units_per_purchase_unit as unitsPerPurchaseUnit,
         coalesce(st.quantity_available, 0) as quantityAvailable
       from product_skus s
       inner join products p on p.id = s.product_id
       left join inventory_stock st
         on st.product_sku_id = s.id
        and st.warehouse_id = @warehouseId
        and st.tenant_id = s.tenant_id
        and @warehouseId != ''
       where s.tenant_id = @tenantId
         and s.status = 'active'
         and s.deleted_at is null
         and p.deleted_at is null
         and (
           @q = ''
           or lower(p.name) like '%' || @q || '%' escape '\\'
           or lower(s.variant_name) like '%' || @q || '%' escape '\\'
           or lower(s.sku) like '%' || @q || '%' escape '\\'
           or lower(coalesce(s.barcode, '')) like '%' || @q || '%' escape '\\'
           or exists (
             select 1 from product_sku_barcodes b
             where b.product_sku_id = s.id
               and b.tenant_id = s.tenant_id
               and b.status = 'active'
               and lower(b.barcode) like '%' || @q || '%' escape '\\'
           )
         )
       order by p.name collate nocase, s.variant_name collate nocase
       limit 50`,
    )
    .all({
      tenantId: DEMO_STORE_TENANT_ID,
      q: query,
      warehouseId: warehouse,
    }) as Array<Record<string, unknown>>;
  return rows.map((r) => mapSkuSearchRow(r, warehouse || undefined));
}

export function getSkuByBarcodeLocal(
  barcode: string,
  warehouseId: string,
  balanceSource: "stock" | "pos" = "stock",
  excludeDraftSaleId?: string | null,
): SkuSearchResult | null {
  const code = barcode.trim();
  if (!code || !warehouseId) return null;
  const match = findBarcodeMatchLocal(code, true);
  if (!match) return null;
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         s.id,
         s.product_id as productId,
         p.name as productName,
         s.variant_name as variantName,
         s.size_value as sizeValue,
         s.size_unit as sizeUnit,
         s.sku,
         s.barcode,
         s.units_per_purchase_unit as unitsPerPurchaseUnit,
         bu.name as baseUnitName,
         pu.name as purchaseUnitName,
         s.cost_price as costPrice,
         coalesce(s.gst_percent, 0) as gstPercent,
         s.hs_code as hsCode,
         s.selling_price as sellingPrice,
         s.selling_price_per_purchase_unit as sellingPricePerPurchaseUnit,
         coalesce(s.sale_discount_percent, 0) as saleDiscountPercent,
         coalesce(st.quantity_available, 0) as quantityAvailable
       from product_skus s
       inner join products p on p.id = s.product_id
       left join units bu on bu.id = s.base_unit_id
       left join units pu on pu.id = s.purchase_unit_id
       left join inventory_stock st
         on st.product_sku_id = s.id
        and st.warehouse_id = ?
        and st.tenant_id = s.tenant_id
       where s.tenant_id = ?
         and s.status = 'active'
         and s.deleted_at is null
         and p.deleted_at is null
         and s.id = ?
       limit 1`,
    )
    .get(warehouseId, DEMO_STORE_TENANT_ID, match.skuId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;

  const quantityAvailable =
    balanceSource === "pos"
      ? Math.max(
          0,
          getInventoryOutBalanceQtyLocal(warehouseId, match.skuId) -
            getDraftSaleReservedQtyLocal(
              warehouseId,
              match.skuId,
              excludeDraftSaleId,
            ),
        )
      : num(row.quantityAvailable);

  return {
    ...mapSkuSearchRow({ ...row, quantityAvailable }, warehouseId),
    scannedQuantityMultiplier: match.quantityMultiplier,
    unitsPerPurchaseUnit: num(row.unitsPerPurchaseUnit, 1),
    baseUnitName: (row.baseUnitName as string | null) ?? null,
    purchaseUnitName: (row.purchaseUnitName as string | null) ?? null,
    sellingPrice: num(row.sellingPrice),
    sellingPricePerPurchaseUnit: numOrNull(row.sellingPricePerPurchaseUnit),
    saleDiscountPercent: num(row.saleDiscountPercent),
    gstPercent: num(row.gstPercent),
    hsCode: (row.hsCode as string | null) ?? null,
  };
}

function lookupProductSkuLocal(
  whereClause: string,
  param: string,
): SkuBarcodeLookupResult | null {
  const code = param.trim();
  if (!code) return null;
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         s.id,
         s.product_id as productId,
         p.name as productName,
         p.status as productStatus,
         s.variant_name as variantName,
         s.sku,
         s.barcode,
         s.size_value as sizeValue,
         s.size_unit as sizeUnit,
         s.base_unit_id as baseUnitId,
         bu.name as baseUnitName,
         s.purchase_unit_id as purchaseUnitId,
         pu.name as purchaseUnitName,
         s.units_per_purchase_unit as unitsPerPurchaseUnit,
         s.cost_price as costPrice,
         coalesce(s.gst_percent, 0) as gstPercent,
         s.hs_code as hsCode,
         s.selling_price as sellingPrice,
         s.selling_price_per_purchase_unit as sellingPricePerPurchaseUnit,
         coalesce(s.sale_discount_percent, 0) as saleDiscountPercent,
         s.reorder_level as reorderLevel,
         s.minimum_stock_level as minimumStockLevel,
         s.maximum_stock_level as maximumStockLevel,
         s.track_inventory as trackInventory,
         s.status
       from product_skus s
       inner join products p on p.id = s.product_id
       left join units bu on bu.id = s.base_unit_id
       left join units pu on pu.id = s.purchase_unit_id
       where s.tenant_id = ?
         and ${whereClause}
       limit 1`,
    )
    .get(DEMO_STORE_TENANT_ID, code) as Record<string, unknown> | undefined;
  if (!row) return null;
  const detail = mapProductSkuRow(row);
  return {
    ...detail,
    productName: String(row.productName ?? ""),
    productStatus: row.productStatus as EntityStatus,
  };
}

export function lookupSkuByBarcodeLocal(
  barcode: string,
): SkuBarcodeLookupResult | null {
  const match = findBarcodeMatchLocal(barcode);
  if (!match) return null;
  const detail = lookupProductSkuLocal("s.id = ?", match.skuId);
  if (!detail) return null;
  return {
    ...detail,
    scannedQuantityMultiplier: match.quantityMultiplier,
  };
}

export function lookupSkuByCodeLocal(
  sku: string,
): SkuBarcodeLookupResult | null {
  return lookupProductSkuLocal("s.sku = ?", sku);
}

function eachInclusiveDate(dateFrom: string, dateTo: string): string[] {
  const days: string[] = [];
  const cur = new Date(`${dateFrom}T00:00:00.000Z`);
  const last = new Date(`${dateTo}T00:00:00.000Z`);
  if (Number.isNaN(cur.getTime()) || Number.isNaN(last.getTime()) || cur > last) {
    return days;
  }
  while (cur <= last) {
    days.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return days;
}

export function listInventoryInOutReportLocal(
  dateFrom: string,
  dateTo: string,
): InventoryInOutReport {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select
         m.id,
         m.product_sku_id as productSkuId,
         s.sku,
         s.variant_name as variantName,
         p.id as productId,
         p.name as productName,
         m.warehouse_id as warehouseId,
         w.name as warehouseName,
         m.movement_type as movementType,
         m.quantity,
         m.reference_type as referenceType,
         m.reference_id as referenceId,
         gr.vendor_id as vendorId,
         v.name as vendorName,
         coalesce(m.reason, '') as reason,
         m.created_at as createdAt
       from inventory_movements m
       inner join product_skus s on s.id = m.product_sku_id
       inner join products p on p.id = s.product_id
       inner join warehouses w on w.id = m.warehouse_id
       left join goods_receipts gr
         on m.reference_type = 'goods_receipt' and m.reference_id = gr.id
       left join vendors v on v.id = gr.vendor_id
       where m.tenant_id = ?
         and m.movement_type in ('PURCHASE_RECEIPT', 'INVENTORY_OUT', 'INVENTORY_OUT_RETURN')
         and date(m.created_at, '+5 hours') >= ?
         and date(m.created_at, '+5 hours') <= ?
       order by m.created_at desc`,
    )
    .all(DEMO_STORE_TENANT_ID, dateFrom, dateTo) as Array<Record<string, unknown>>;

  const inboundItems: InventoryMovementListItem[] = [];
  const outboundItems: InventoryMovementListItem[] = [];
  const qtyByDay = new Map<string, { inboundQty: number; outboundQty: number }>();

  for (const r of rows) {
    const item: InventoryMovementListItem = {
      id: String(r.id),
      productSkuId: String(r.productSkuId),
      sku: String(r.sku),
      variantName: String(r.variantName ?? ""),
      productId: r.productId != null ? String(r.productId) : undefined,
      productName: r.productName != null ? String(r.productName) : undefined,
      warehouseId: String(r.warehouseId),
      warehouseName: String(r.warehouseName ?? ""),
      movementType: r.movementType as InventoryMovementType,
      quantity: num(r.quantity),
      referenceType: (r.referenceType as string | null) ?? null,
      referenceId: (r.referenceId as string | null) ?? null,
      vendorId: r.vendorId != null ? String(r.vendorId) : null,
      vendorName: r.vendorName != null ? String(r.vendorName) : null,
      reason: String(r.reason ?? ""),
      createdAt: String(r.createdAt),
    };
    const day = businessDateIso(String(r.createdAt)); // store (PK) day
    const bucket = qtyByDay.get(day) ?? { inboundQty: 0, outboundQty: 0 };
    if (
      item.movementType === "PURCHASE_RECEIPT" ||
      item.movementType === "INVENTORY_OUT_RETURN"
    ) {
      inboundItems.push(item);
      bucket.inboundQty += item.quantity;
    } else if (item.movementType === "INVENTORY_OUT") {
      outboundItems.push(item);
      bucket.outboundQty += item.quantity;
    }
    qtyByDay.set(day, bucket);
  }

  return {
    dateFrom,
    dateTo,
    inbound: {
      items: inboundItems,
      quantityTotal: inboundItems.reduce((sum, i) => sum + i.quantity, 0),
      lineCount: inboundItems.length,
    },
    outbound: {
      items: outboundItems,
      quantityTotal: outboundItems.reduce((sum, i) => sum + i.quantity, 0),
      lineCount: outboundItems.length,
    },
    byDay: eachInclusiveDate(dateFrom, dateTo).map((date) => {
      const bucket = qtyByDay.get(date);
      return {
        date,
        inboundQty: bucket?.inboundQty ?? 0,
        outboundQty: bucket?.outboundQty ?? 0,
      };
    }),
  };
}

export function getPurchaseOrderLocal(id: string): PurchaseOrderDetail | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         po.id,
         po.po_number as poNumber,
         po.vendor_id as vendorId,
         coalesce(v.name, '') as vendorName,
         po.warehouse_id as warehouseId,
         coalesce(w.name, '') as warehouseName,
         po.status,
         po.order_date as orderDate,
         po.expected_date as expectedDate,
         po.subtotal,
         po.discount,
         po.tax,
         po.other_charges as otherCharges,
         po.total,
         coalesce(po.notes, '') as notes,
         po.created_at as createdAt,
         po.updated_at as updatedAt
       from purchase_orders po
       left join vendors v on v.id = po.vendor_id
       left join warehouses w on w.id = po.warehouse_id
       where po.id = ? and po.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    poNumber: String(row.poNumber),
    vendorId: String(row.vendorId),
    vendorName: String(row.vendorName ?? ""),
    warehouseId: String(row.warehouseId),
    warehouseName: String(row.warehouseName ?? ""),
    status: row.status as PurchaseOrderStatus,
    orderDate: String(row.orderDate),
    expectedDate: (row.expectedDate as string | null) ?? null,
    subtotal: num(row.subtotal),
    discount: num(row.discount),
    tax: num(row.tax),
    otherCharges: num(row.otherCharges),
    total: num(row.total),
    notes: String(row.notes ?? ""),
    items: listPurchaseOrderItemsLocal(id),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

function listPurchaseOrderItemsLocal(purchaseOrderId: string): PurchaseOrderItemRow[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select
         i.id,
         i.product_sku_id as productSkuId,
         i.vendor_sku_id as vendorSkuId,
         coalesce(p.name, '') as productName,
         coalesce(s.variant_name, '') as variantName,
         coalesce(s.sku, '') as sku,
         vs.vendor_sku_code as vendorSkuCode,
         i.purchase_unit_id as purchaseUnitId,
         pu.name as purchaseUnitName,
         bu.name as baseUnitName,
         i.units_per_purchase_unit as unitsPerPurchaseUnit,
         i.order_unit as orderUnit,
         i.quantity,
         i.unit_cost as unitCost,
         i.discount,
         i.tax,
         i.line_total as lineTotal,
         coalesce(vs.minimum_order_quantity, 0) as minimumOrderQuantity
       from purchase_order_items i
       left join product_skus s on s.id = i.product_sku_id
       left join products p on p.id = s.product_id
       left join units pu on pu.id = i.purchase_unit_id
       left join units bu on bu.id = s.base_unit_id
       left join vendor_skus vs on vs.id = i.vendor_sku_id
       where i.purchase_order_id = ? and i.tenant_id = ?
       order by i.created_at, i.id`,
    )
    .all(purchaseOrderId, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    productSkuId: String(r.productSkuId),
    vendorSkuId: String(r.vendorSkuId ?? ""),
    productName: String(r.productName ?? ""),
    variantName: String(r.variantName ?? ""),
    sku: String(r.sku ?? ""),
    vendorSkuCode: (r.vendorSkuCode as string | null) ?? null,
    purchaseUnitId: (r.purchaseUnitId as string | null) ?? null,
    purchaseUnitName: (r.purchaseUnitName as string | null) ?? null,
    baseUnitName: (r.baseUnitName as string | null) ?? null,
    unitsPerPurchaseUnit: num(r.unitsPerPurchaseUnit, 1),
    orderUnit: r.orderUnit === "pc" ? "pc" : "box",
    quantity: num(r.quantity),
    unitCost: num(r.unitCost),
    discount: num(r.discount),
    tax: num(r.tax),
    lineTotal: num(r.lineTotal),
    minimumOrderQuantity: num(r.minimumOrderQuantity),
  }));
}

export function getReceivingDraftLocal(poId: string): ReceivingDraft | null {
  const po = getPurchaseOrderLocal(poId);
  if (!po) return null;
  const db = getLocalDb();
  const priceRows = db
    .prepare(
      `select
         i.id as purchaseOrderItemId,
         vs.purchase_price as currentVendorPurchasePrice,
         s.selling_price as currentSellingPrice,
         coalesce(s.gst_percent, 0) as gstPercent
       from purchase_order_items i
       left join product_skus s on s.id = i.product_sku_id
       left join vendor_skus vs on vs.id = i.vendor_sku_id
       where i.purchase_order_id = ? and i.tenant_id = ?`,
    )
    .all(poId, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;
  const prices = new Map(
    priceRows.map((r) => [
      String(r.purchaseOrderItemId),
      {
        currentVendorPurchasePrice: numOrNull(r.currentVendorPurchasePrice),
        currentSellingPrice: num(r.currentSellingPrice),
        gstPercent: num(r.gstPercent),
      },
    ]),
  );
  const items: ReceivingLineDraft[] = po.items.map((item) => {
    const extra = prices.get(item.id);
    return {
      purchaseOrderItemId: item.id,
      productSkuId: item.productSkuId,
      vendorSkuId: item.vendorSkuId || null,
      productName: item.productName,
      variantName: item.variantName,
      sku: item.sku,
      vendorSkuCode: item.vendorSkuCode,
      purchaseUnitId: item.purchaseUnitId,
      purchaseUnitName: item.purchaseUnitName,
      baseUnitName: item.baseUnitName ?? null,
      unitsPerPurchaseUnit: item.unitsPerPurchaseUnit,
      orderUnit: item.orderUnit ?? "box",
      orderedQuantity: item.quantity,
      poUnitCost: item.unitCost,
      poItemTax: item.tax,
      currentVendorPurchasePrice: extra?.currentVendorPurchasePrice ?? null,
      currentSellingPrice: extra?.currentSellingPrice ?? 0,
      gstPercent: extra?.gstPercent ?? 0,
      barcodes: listSkuBarcodesLocal(item.productSkuId),
    };
  });
  return {
    purchaseOrderId: po.id,
    poNumber: po.poNumber,
    vendorId: po.vendorId,
    vendorName: po.vendorName,
    warehouseId: po.warehouseId,
    warehouseName: po.warehouseName,
    status: po.status,
    items,
  };
}

export function getGoodsReceiptLocal(id: string): GoodsReceiptDetail | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         gr.id,
         gr.receipt_number as receiptNumber,
         gr.purchase_order_id as purchaseOrderId,
         coalesce(po.po_number, '') as poNumber,
         gr.vendor_id as vendorId,
         coalesce(v.name, '') as vendorName,
         gr.warehouse_id as warehouseId,
         coalesce(w.name, '') as warehouseName,
         gr.status,
         gr.received_at as receivedAt,
         gr.voucher_number as voucherNumber,
         gr.subtotal,
         gr.discount,
         gr.tax,
         coalesce(gr.adv_tax, 0) as advTax,
         coalesce(gr.gst, 0) as gst,
         coalesce(gr.incentive, 0) as incentive,
         coalesce(gr.shelf_rent, 0) as shelfRent,
         gr.other_charges as otherCharges,
         coalesce(gr.return_credit, 0) as returnCredit,
         gr.total,
         coalesce(gr.amount_paid, gr.total) as amountPaid,
         coalesce(gr.notes, '') as notes,
         gr.created_at as createdAt,
         gr.updated_at as updatedAt
       from goods_receipts gr
       left join purchase_orders po on po.id = gr.purchase_order_id
       left join vendors v on v.id = gr.vendor_id
       left join warehouses w on w.id = gr.warehouse_id
       where gr.id = ? and gr.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as Record<string, unknown> | undefined;
  if (!row) return null;

  const items = db
    .prepare(
      `select
         i.id,
         i.purchase_order_item_id as purchaseOrderItemId,
         i.product_sku_id as productSkuId,
         i.vendor_sku_id as vendorSkuId,
         coalesce(p.name, '') as productName,
         coalesce(s.variant_name, '') as variantName,
         coalesce(s.sku, '') as sku,
         vs.vendor_sku_code as vendorSkuCode,
         i.purchase_unit_id as purchaseUnitId,
         pu.name as purchaseUnitName,
         i.units_per_purchase_unit as unitsPerPurchaseUnit,
         i.ordered_quantity as orderedQuantity,
         i.received_quantity as receivedQuantity,
         i.bonus_quantity as bonusQuantity,
         i.po_unit_cost as poUnitCost,
         i.receiving_unit_cost as receivingUnitCost,
         i.discount_percent as discountPercent,
         coalesce(i.sale_tax, 0) as saleTax,
         coalesce(i.adv_tax, 0) as advTax,
         coalesce(i.gst, 0) as gst,
         i.line_total as lineTotal
       from goods_receipt_items i
       left join product_skus s on s.id = i.product_sku_id
       left join products p on p.id = s.product_id
       left join units pu on pu.id = i.purchase_unit_id
       left join vendor_skus vs on vs.id = i.vendor_sku_id
       where i.goods_receipt_id = ? and i.tenant_id = ?
       order by i.created_at, i.id`,
    )
    .all(id, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;

  return {
    id: String(row.id),
    receiptNumber: String(row.receiptNumber),
    purchaseOrderId: String(row.purchaseOrderId),
    poNumber: String(row.poNumber ?? ""),
    vendorId: (row.vendorId as string | null) ?? null,
    vendorName: (row.vendorName as string | null) || null,
    warehouseId: String(row.warehouseId),
    warehouseName: String(row.warehouseName ?? ""),
    status: row.status as GoodsReceiptStatus,
    receivedAt: (row.receivedAt as string | null) ?? null,
    voucherNumber: (row.voucherNumber as string | null) ?? null,
    subtotal: num(row.subtotal),
    discount: num(row.discount),
    saleTax: num(row.tax),
    advTax: num(row.advTax),
    gst: num(row.gst),
    incentive: num(row.incentive),
    shelfRent: num(row.shelfRent),
    tax: num(row.tax),
    otherCharges: num(row.otherCharges),
    returnCredit: num(row.returnCredit),
    total: num(row.total),
    amountPaid: num(row.amountPaid),
    notes: String(row.notes ?? ""),
    items: items.map((r) => ({
      id: String(r.id),
      purchaseOrderItemId: (r.purchaseOrderItemId as string | null) ?? null,
      productSkuId: String(r.productSkuId),
      vendorSkuId: (r.vendorSkuId as string | null) ?? null,
      productName: String(r.productName ?? ""),
      variantName: String(r.variantName ?? ""),
      sku: String(r.sku ?? ""),
      vendorSkuCode: (r.vendorSkuCode as string | null) ?? null,
      purchaseUnitId: (r.purchaseUnitId as string | null) ?? null,
      purchaseUnitName: (r.purchaseUnitName as string | null) ?? null,
      unitsPerPurchaseUnit: num(r.unitsPerPurchaseUnit, 1),
      orderedQuantity: num(r.orderedQuantity),
      receivedQuantity: num(r.receivedQuantity),
      bonusQuantity: num(r.bonusQuantity),
      poUnitCost: num(r.poUnitCost),
      receivingUnitCost: num(r.receivingUnitCost),
      discountPercent: num(r.discountPercent),
      saleTax: num(r.saleTax),
      advTax: num(r.advTax),
      gst: num(r.gst),
      lineTotal: num(r.lineTotal),
    })),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function getInventoryOutLocal(id: string): InventoryOutDetail | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         o.id,
         o.out_number as outNumber,
         o.warehouse_id as warehouseId,
         coalesce(w.name, '') as warehouseName,
         o.out_date as outDate,
         o.reference,
         coalesce(o.notes, '') as notes,
         o.status,
         o.subtotal,
         o.total,
         o.created_at as createdAt,
         o.updated_at as updatedAt
       from inventory_outs o
       left join warehouses w on w.id = o.warehouse_id
       where o.id = ? and o.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as Record<string, unknown> | undefined;
  if (!row) return null;

  const items = db
    .prepare(
      `select
         i.id,
         i.product_sku_id as productSkuId,
         coalesce(p.name, '') as productName,
         coalesce(s.variant_name, '') as variantName,
         coalesce(s.sku, '') as sku,
         s.barcode,
         i.quantity,
         i.unit_cost as unitCost
       from inventory_out_lines i
       left join product_skus s on s.id = i.product_sku_id
       left join products p on p.id = s.product_id
       where i.inventory_out_id = ? and i.tenant_id = ?
       order by i.created_at, i.id`,
    )
    .all(id, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;

  return {
    id: String(row.id),
    outNumber: String(row.outNumber),
    warehouseId: String(row.warehouseId),
    warehouseName: String(row.warehouseName ?? ""),
    outDate: String(row.outDate),
    reference: (row.reference as string | null) ?? null,
    notes: String(row.notes ?? ""),
    status: row.status as InventoryOutStatus,
    subtotal: num(row.subtotal),
    total: num(row.total),
    items: items.map((r) => {
      const quantity = num(r.quantity);
      const unitCost = num(r.unitCost);
      return {
        id: String(r.id),
        productSkuId: String(r.productSkuId),
        productName: String(r.productName ?? ""),
        variantName: String(r.variantName ?? ""),
        sku: String(r.sku ?? ""),
        barcode: (r.barcode as string | null) ?? null,
        quantity,
        unitCost,
        lineTotal: Math.round(quantity * unitCost * 10000) / 10000,
      };
    }),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function getVendorReturnLocal(id: string): VendorReturnDetail | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         vr.id,
         vr.return_number as returnNumber,
         vr.vendor_id as vendorId,
         coalesce(v.name, '') as vendorName,
         vr.warehouse_id as warehouseId,
         coalesce(w.name, '') as warehouseName,
         vr.return_date as returnDate,
         coalesce(vr.notes, '') as notes,
         vr.status,
         vr.subtotal,
         vr.total,
         vr.created_at as createdAt,
         vr.updated_at as updatedAt
       from vendor_returns vr
       left join vendors v on v.id = vr.vendor_id
       left join warehouses w on w.id = vr.warehouse_id
       where vr.id = ? and vr.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as Record<string, unknown> | undefined;
  if (!row) return null;

  const items = db
    .prepare(
      `select
         i.id,
         i.product_sku_id as productSkuId,
         i.vendor_sku_id as vendorSkuId,
         coalesce(p.name, '') as productName,
         coalesce(s.variant_name, '') as variantName,
         coalesce(s.sku, '') as sku,
         s.barcode,
         i.purchase_unit_id as purchaseUnitId,
         pu.name as purchaseUnitName,
         i.units_per_purchase_unit as unitsPerPurchaseUnit,
         i.quantity,
         i.unit_cost as unitCost,
         i.reason,
         i.settlement,
         i.goods_receipt_id as goodsReceiptId
       from vendor_return_items i
       left join product_skus s on s.id = i.product_sku_id
       left join products p on p.id = s.product_id
       left join units pu on pu.id = i.purchase_unit_id
       where i.vendor_return_id = ? and i.tenant_id = ?
       order by i.created_at, i.id`,
    )
    .all(id, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;

  return {
    id: String(row.id),
    returnNumber: String(row.returnNumber),
    vendorId: String(row.vendorId),
    vendorName: String(row.vendorName ?? ""),
    warehouseId: String(row.warehouseId),
    warehouseName: String(row.warehouseName ?? ""),
    returnDate: String(row.returnDate),
    notes: String(row.notes ?? ""),
    status: row.status as VendorReturnStatus,
    subtotal: num(row.subtotal),
    total: num(row.total),
    items: items.map((r) => {
      const quantity = num(r.quantity);
      const unitCost = num(r.unitCost);
      const unitsPer = num(r.unitsPerPurchaseUnit, 1) || 1;
      return {
        id: String(r.id),
        productSkuId: String(r.productSkuId),
        vendorSkuId: (r.vendorSkuId as string | null) ?? null,
        productName: String(r.productName ?? ""),
        variantName: String(r.variantName ?? ""),
        sku: String(r.sku ?? ""),
        barcode: (r.barcode as string | null) ?? null,
        purchaseUnitId: (r.purchaseUnitId as string | null) ?? null,
        purchaseUnitName: (r.purchaseUnitName as string | null) ?? null,
        unitsPerPurchaseUnit: unitsPer,
        quantity,
        unitCost,
        lineTotal:
          Math.round((quantity / unitsPer) * unitCost * 10000) / 10000,
        reason: r.reason as VendorReturnReason,
        settlement: (r.settlement as VendorReturnSettlement | null) ?? null,
        goodsReceiptId: (r.goodsReceiptId as string | null) ?? null,
      };
    }),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function getInventoryOutReturnLocal(
  id: string,
): InventoryOutReturnDetail | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         r.id,
         r.return_number as returnNumber,
         r.warehouse_id as warehouseId,
         coalesce(w.name, '') as warehouseName,
         r.return_date as returnDate,
         coalesce(r.notes, '') as notes,
         r.status,
         r.subtotal,
         r.total,
         r.created_at as createdAt,
         r.updated_at as updatedAt
       from inventory_out_returns r
       left join warehouses w on w.id = r.warehouse_id
       where r.id = ? and r.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as Record<string, unknown> | undefined;
  if (!row) return null;

  const items = db
    .prepare(
      `select
         i.id,
         i.product_sku_id as productSkuId,
         coalesce(p.name, '') as productName,
         coalesce(s.variant_name, '') as variantName,
         coalesce(s.sku, '') as sku,
         s.barcode,
         i.quantity,
         i.unit_cost as unitCost,
         i.inventory_out_item_id as inventoryOutItemId
       from inventory_out_return_items i
       left join product_skus s on s.id = i.product_sku_id
       left join products p on p.id = s.product_id
       where i.inventory_out_return_id = ? and i.tenant_id = ?
       order by i.created_at, i.id`,
    )
    .all(id, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;

  return {
    id: String(row.id),
    returnNumber: String(row.returnNumber),
    warehouseId: String(row.warehouseId),
    warehouseName: String(row.warehouseName ?? ""),
    returnDate: String(row.returnDate),
    notes: String(row.notes ?? ""),
    status: row.status as InventoryOutReturnStatus,
    subtotal: num(row.subtotal),
    total: num(row.total),
    items: items.map((r) => {
      const quantity = num(r.quantity);
      const unitCost = num(r.unitCost);
      return {
        id: String(r.id),
        productSkuId: String(r.productSkuId),
        productName: String(r.productName ?? ""),
        variantName: String(r.variantName ?? ""),
        sku: String(r.sku ?? ""),
        barcode: (r.barcode as string | null) ?? null,
        quantity,
        unitCost,
        lineTotal: Math.round(quantity * unitCost * 10000) / 10000,
        inventoryOutItemId: (r.inventoryOutItemId as string | null) ?? null,
      };
    }),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function getSaleLocal(id: string): SaleDetail | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         s.id,
         s.sale_number as saleNumber,
         s.warehouse_id as warehouseId,
         coalesce(w.name, '') as warehouseName,
         s.status,
         s.subtotal,
         s.gst_rate as gstRate,
         s.gst_amount as gstAmount,
         s.sales_tax_rate as salesTaxRate,
         s.sales_tax_amount as salesTaxAmount,
         s.total,
         s.device_id as deviceId,
         s.posted_by as postedBy,
         s.posted_at as postedAt,
         coalesce(s.customer_name, 'CASH SALES CUSTOMER') as customerName,
         s.posted_by_name as postedByName,
         s.cash_tendered as cashTendered,
         coalesce(s.notes, '') as notes,
         s.fbr_invoice_number as fbrInvoiceNumber,
         s.fbr_status as fbrStatus,
         s.fbr_error as fbrError,
         s.fbr_submitted_at as fbrSubmittedAt,
         s.fbr_seller_ntn as fbrSellerNtn,
         s.created_at as createdAt,
         s.updated_at as updatedAt
       from sales s
       left join warehouses w on w.id = s.warehouse_id
       where s.id = ? and s.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as Record<string, unknown> | undefined;
  if (!row) return null;

  const items = db
    .prepare(
      `select
         l.id,
         l.product_sku_id as productSkuId,
         coalesce(p.name, '') as productName,
         coalesce(sk.variant_name, '') as variantName,
         sk.size_value as sizeValue,
         sk.size_unit as sizeUnit,
         coalesce(sk.sku, '') as sku,
         l.barcode,
         l.quantity,
         l.unit_price as unitPrice,
         l.line_total as lineTotal,
         coalesce(l.gst_percent, 0) as gstPercent,
         l.hs_code as hsCode,
         coalesce(l.discount_percent, 0) as discountPercent,
         coalesce(l.foc_quantity, 0) as focQuantity,
         coalesce(l.quantity_corrected, 0) as quantityCorrected,
         l.sell_unit as sellUnit
       from sale_lines l
       left join product_skus sk on sk.id = l.product_sku_id
       left join products p on p.id = sk.product_id
       where l.sale_id = ? and l.tenant_id = ?
       order by l.created_at, l.id`,
    )
    .all(id, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;

  const payments = db
    .prepare(
      `select
         id,
         method,
         amount,
         coalesce(reference, '') as reference
       from sale_payments
       where sale_id = ? and tenant_id = ?
       order by created_at, id`,
    )
    .all(id, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;

  return {
    id: String(row.id),
    saleNumber: String(row.saleNumber),
    warehouseId: String(row.warehouseId),
    warehouseName: String(row.warehouseName ?? ""),
    status: row.status as SaleStatus,
    subtotal: num(row.subtotal),
    gstRate: num(row.gstRate),
    gstAmount: num(row.gstAmount),
    salesTaxRate: num(row.salesTaxRate),
    salesTaxAmount: num(row.salesTaxAmount),
    total: num(row.total),
    deviceId: (row.deviceId as string | null) ?? null,
    postedBy: (row.postedBy as string | null) ?? null,
    postedAt: (row.postedAt as string | null) ?? null,
    customerName: String(row.customerName ?? "CASH SALES CUSTOMER"),
    postedByName: (row.postedByName as string | null) ?? null,
    cashTendered:
      row.cashTendered != null && row.cashTendered !== ""
        ? num(row.cashTendered)
        : null,
    notes: String(row.notes ?? ""),
    fbrInvoiceNumber: (row.fbrInvoiceNumber as string | null) ?? null,
    fbrStatus: asFbrInvoiceStatus(row.fbrStatus),
    fbrError: (row.fbrError as string | null) ?? null,
    fbrSubmittedAt: (row.fbrSubmittedAt as string | null) ?? null,
    fbrSellerNtn: (row.fbrSellerNtn as string | null) ?? null,
    items: items.map((r) => ({
      id: String(r.id),
      productSkuId: String(r.productSkuId),
      productName: String(r.productName ?? ""),
      variantName: String(r.variantName ?? ""),
      sizeValue: (r.sizeValue as string | null) ?? null,
      sizeUnit: (r.sizeUnit as string | null) ?? null,
      sku: String(r.sku ?? ""),
      barcode: (r.barcode as string | null) ?? null,
      quantity: num(r.quantity),
      unitPrice: num(r.unitPrice),
      lineTotal: num(r.lineTotal),
      gstPercent: num(r.gstPercent),
      hsCode: (r.hsCode as string | null) ?? null,
      sellUnit: (r.sellUnit as "pc" | "box") ?? "pc",
      discountPercent: num(r.discountPercent),
      focQuantity: num(r.focQuantity),
      quantityCorrected: Number(r.quantityCorrected) === 1,
    })),
    payments: payments.map((r) => ({
      id: String(r.id),
      method: r.method as SalePaymentMethod,
      amount: num(r.amount),
      reference: String(r.reference ?? ""),
    })),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function listPendingFbrSalesLocal(): SaleDetail[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select id
       from sales
       where tenant_id = ?
         and status = 'POSTED'
         and fbr_status = 'pending'
       order by posted_at asc, created_at asc`,
    )
    .all(DEMO_STORE_TENANT_ID) as { id: string }[];
  return rows
    .map((row) => getSaleLocal(row.id))
    .filter((sale): sale is SaleDetail => sale != null);
}

export function getReturnableSaleLinesLocal(
  saleId: string,
): ReturnableSaleLine[] {
  const db = getLocalDb();
  const sale = db
    .prepare(
      `select id from sales where id = ? and tenant_id = ? and status = 'POSTED'`,
    )
    .get(saleId, DEMO_STORE_TENANT_ID) as { id: string } | undefined;
  if (!sale) return [];

  const lines = db
    .prepare(
      `select
         l.id as saleLineId,
         l.product_sku_id as productSkuId,
         coalesce(p.name, '') as productName,
         coalesce(sk.variant_name, '') as variantName,
         sk.size_value as sizeValue,
         sk.size_unit as sizeUnit,
         coalesce(sk.sku, '') as sku,
         l.barcode,
         l.quantity as soldQuantity,
         l.unit_price as unitPrice,
         coalesce(l.discount_percent, 0) as discountPercent,
         l.sell_unit as sellUnit
       from sale_lines l
       left join product_skus sk on sk.id = l.product_sku_id
       left join products p on p.id = sk.product_id
       where l.sale_id = ? and l.tenant_id = ?
       order by l.created_at, l.id`,
    )
    .all(saleId, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;

  return lines
    .map((row) => {
      const returned = db
        .prepare(
          `select coalesce(sum(quantity), 0) as qty
           from sale_return_lines
           where tenant_id = ? and sale_line_id = ?`,
        )
        .get(DEMO_STORE_TENANT_ID, String(row.saleLineId)) as {
        qty: number;
      };
      const soldQuantity = num(row.soldQuantity);
      const returnedQuantity = num(returned?.qty);
      const returnableQuantity = Math.max(
        0,
        Math.round((soldQuantity - returnedQuantity) * 10000) / 10000,
      );
      return {
        saleLineId: String(row.saleLineId),
        productSkuId: String(row.productSkuId),
        productName: String(row.productName ?? ""),
        variantName: String(row.variantName ?? ""),
        sizeValue: (row.sizeValue as string | null) ?? null,
        sizeUnit: (row.sizeUnit as string | null) ?? null,
        sku: String(row.sku ?? ""),
        barcode: (row.barcode as string | null) ?? null,
        soldQuantity,
        returnedQuantity,
        returnableQuantity,
        unitPrice: num(row.unitPrice),
        discountPercent: num(row.discountPercent),
        sellUnit: (row.sellUnit as "pc" | "box") ?? "pc",
      };
    })
    .filter((line) => line.returnableQuantity > 0);
}

export function getSaleReturnLocal(id: string): SaleReturnDetail | null {
  const db = getLocalDb();
  const row = db
    .prepare(
      `select
         r.id,
         r.return_number as returnNumber,
         r.sale_id as saleId,
         s.sale_number as saleNumber,
         r.warehouse_id as warehouseId,
         coalesce(w.name, '') as warehouseName,
         r.return_date as returnDate,
         r.status,
         r.subtotal,
         r.gst_rate as gstRate,
         r.gst_amount as gstAmount,
         r.sales_tax_rate as salesTaxRate,
         r.sales_tax_amount as salesTaxAmount,
         r.refund_total as refundTotal,
         r.refund_method as refundMethod,
         r.notes,
         r.processed_by as processedBy,
         r.processed_by_name as processedByName,
         r.issued_by as issuedBy,
         r.issued_by_name as issuedByName,
         r.refunded_by as refundedBy,
         r.refunded_by_name as refundedByName,
         r.refunded_at as refundedAt,
         r.applied_to_sale_id as appliedToSaleId,
         r.completion_mode as completionMode,
         r.created_at as createdAt,
         r.updated_at as updatedAt
       from sale_returns r
       left join sales s on s.id = r.sale_id
       left join warehouses w on w.id = r.warehouse_id
       where r.id = ? and r.tenant_id = ?`,
    )
    .get(id, DEMO_STORE_TENANT_ID) as Record<string, unknown> | undefined;
  if (!row) return null;

  const items = db
    .prepare(
      `select
         l.id,
         l.sale_line_id as saleLineId,
         l.product_sku_id as productSkuId,
         coalesce(p.name, '') as productName,
         coalesce(sk.variant_name, '') as variantName,
         sk.size_value as sizeValue,
         sk.size_unit as sizeUnit,
         coalesce(sk.sku, '') as sku,
         l.barcode,
         l.quantity,
         l.unit_price as unitPrice,
         coalesce(l.discount_percent, 0) as discountPercent,
         l.line_total as lineTotal,
         l.sell_unit as sellUnit
       from sale_return_lines l
       left join product_skus sk on sk.id = l.product_sku_id
       left join products p on p.id = sk.product_id
       where l.sale_return_id = ? and l.tenant_id = ?
       order by l.created_at, l.id`,
    )
    .all(id, DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;

  const sale = getSaleLocal(String(row.saleId));
  if (!sale) return null;

  return {
    id: String(row.id),
    returnNumber: String(row.returnNumber),
    saleId: String(row.saleId),
    saleNumber: String(row.saleNumber ?? sale.saleNumber),
    warehouseId: String(row.warehouseId),
    warehouseName: String(row.warehouseName ?? ""),
    returnDate: String(row.returnDate),
    status: String(row.status) as SaleReturnDetail["status"],
    subtotal: num(row.subtotal),
    gstRate: num(row.gstRate),
    gstAmount: num(row.gstAmount),
    salesTaxRate: num(row.salesTaxRate),
    salesTaxAmount: num(row.salesTaxAmount),
    refundTotal: num(row.refundTotal),
    refundMethod: row.refundMethod as SalePaymentMethod,
    notes: String(row.notes ?? ""),
    processedBy: (row.processedBy as string | null) ?? (row.issuedBy as string | null) ?? null,
    processedByName:
      String(row.processedByName ?? row.issuedByName ?? "").trim() || null,
    issuedBy: (row.issuedBy as string | null) ?? (row.processedBy as string | null) ?? null,
    issuedByName:
      String(row.issuedByName ?? row.processedByName ?? "").trim() || null,
    refundedBy: (row.refundedBy as string | null) ?? null,
    refundedByName: String(row.refundedByName ?? "").trim() || null,
    refundedAt: (row.refundedAt as string | null) ?? null,
    appliedToSaleId: (row.appliedToSaleId as string | null) ?? null,
    completionMode: (row.completionMode as SaleReturnDetail["completionMode"]) ?? null,
    sale,
    items: items.map((r) => ({
      id: String(r.id),
      saleLineId: String(r.saleLineId),
      productSkuId: String(r.productSkuId),
      productName: String(r.productName ?? ""),
      variantName: String(r.variantName ?? ""),
      sizeValue: (r.sizeValue as string | null) ?? null,
      sizeUnit: (r.sizeUnit as string | null) ?? null,
      sku: String(r.sku ?? ""),
      barcode: (r.barcode as string | null) ?? null,
      quantity: num(r.quantity),
      unitPrice: num(r.unitPrice),
      discountPercent: num(r.discountPercent),
      lineTotal: num(r.lineTotal),
      sellUnit: (r.sellUnit as "pc" | "box") ?? "pc",
    })),
    createdAt: String(row.createdAt),
    updatedAt: String(row.updatedAt),
  };
}

export function resolveSaleByNumberLocal(
  saleNumber: string,
): { id: string; saleNumber: string } | null {
  const db = getLocalDb();
  const trimmed = saleNumber.trim();
  if (!trimmed) return null;

  const row = db
    .prepare(
      `select id, sale_number as saleNumber
       from sales
       where tenant_id = @tenantId and lower(sale_number) = lower(@saleNumber)
       limit 1`,
    )
    .get({ tenantId: DEMO_STORE_TENANT_ID, saleNumber: trimmed }) as
    | { id: string; saleNumber: string }
    | undefined;

  return row ?? null;
}
