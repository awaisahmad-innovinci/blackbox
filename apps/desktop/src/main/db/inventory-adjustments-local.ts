import type { InventoryAdjustmentDetail } from "@blackbox/shared";
import {
  DEMO_STORE_TENANT_ID,
  INVENTORY_ADJUSTMENT_REASON_LABELS,
  isInventoryAdjustmentLocation,
  isInventoryAdjustmentReason,
} from "@blackbox/shared";
import { getLocalDb } from "./index";
import { applyStockDeltaLocal } from "./stock-local";
import { upsertInventoryMovementLocal } from "./movements-local";
import {
  getInventoryOutBalanceQtyLocal,
  rebuildInventoryOutBalanceFromDocumentsLocal,
} from "./inventory-out-balance-local";

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function isoDate(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.trim()) return value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return fallback;
}

function mapRow(row: Record<string, unknown>): InventoryAdjustmentDetail {
  return {
    id: String(row.id),
    warehouseId: String(row.warehouseId),
    warehouseName: String(row.warehouseName ?? ""),
    productSkuId: String(row.productSkuId),
    sku: String(row.sku ?? ""),
    variantName: String(row.variantName ?? ""),
    location: String(row.location) as InventoryAdjustmentDetail["location"],
    quantity: Number(row.quantity ?? 0),
    reason: String(row.reason) as InventoryAdjustmentDetail["reason"],
    createdByUserId: (row.createdByUserId as string | null) ?? null,
    approvedByUserId: (row.approvedByUserId as string | null) ?? null,
    createdAt: String(row.createdAt),
  };
}

export function upsertInventoryAdjustmentLocal(
  row: InventoryAdjustmentDetail,
): void {
  const db = getLocalDb();
  db.prepare(
    `insert into inventory_adjustments (
      id, tenant_id, warehouse_id, product_sku_id, location, quantity, reason,
      created_by_user_id, approved_by_user_id, created_at, sync_status, server_updated_at
    ) values (
      @id, @tenantId, @warehouseId, @productSkuId, @location, @quantity, @reason,
      @createdByUserId, @approvedByUserId, @createdAt, 'synced', @serverUpdatedAt
    )
    on conflict(id) do update set
      warehouse_id = excluded.warehouse_id,
      product_sku_id = excluded.product_sku_id,
      location = excluded.location,
      quantity = excluded.quantity,
      reason = excluded.reason,
      created_by_user_id = excluded.created_by_user_id,
      approved_by_user_id = excluded.approved_by_user_id,
      created_at = excluded.created_at,
      sync_status = 'synced',
      server_updated_at = excluded.server_updated_at`,
  ).run({
    id: row.id,
    tenantId: DEMO_STORE_TENANT_ID,
    warehouseId: row.warehouseId,
    productSkuId: row.productSkuId,
    location: row.location,
    quantity: row.quantity,
    reason: row.reason,
    createdByUserId: row.createdByUserId,
    approvedByUserId: row.approvedByUserId,
    createdAt: row.createdAt,
    serverUpdatedAt: row.createdAt,
  });
}

export function upsertInventoryAdjustmentsLocal(
  rows: InventoryAdjustmentDetail[],
): void {
  const db = getLocalDb();
  const tx = db.transaction(() => {
    for (const row of rows) upsertInventoryAdjustmentLocal(row);
  });
  tx();
}

export function applyInventoryAdjustmentLocal(
  payload: Record<string, unknown>,
  entityId: string,
): void {
  const db = getLocalDb();
  const existing = db
    .prepare(`select 1 from inventory_adjustments where id = ? limit 1`)
    .get(entityId);
  if (existing) return;

  const location = String(payload.location ?? "");
  const reason = String(payload.reason ?? "");
  if (!isInventoryAdjustmentLocation(location)) {
    throw new Error("Choose warehouse or floor");
  }
  if (!isInventoryAdjustmentReason(reason)) {
    throw new Error("Choose Lost or Stolen");
  }
  const quantity = round4(Number(payload.quantity ?? 0));
  if (!(quantity > 0)) {
    throw new Error("Quantity must be greater than zero");
  }
  const warehouseId = String(payload.warehouseId ?? "");
  const productSkuId = String(payload.productSkuId ?? "");
  if (!warehouseId || !productSkuId) {
    throw new Error("Warehouse and SKU are required");
  }

  const sku = db
    .prepare(
      `select sku, variant_name as variantName, track_inventory as trackInventory
       from product_skus
       where id = ? and tenant_id = ?`,
    )
    .get(productSkuId, DEMO_STORE_TENANT_ID) as
    | { sku: string; variantName: string; trackInventory: number }
    | undefined;
  if (!sku) throw new Error("SKU not found");
  if (!sku.trackInventory) {
    throw new Error("This SKU does not track inventory");
  }

  const warehouse = db
    .prepare(
      `select name, status from warehouses where id = ? and tenant_id = ?`,
    )
    .get(warehouseId, DEMO_STORE_TENANT_ID) as
    | { name: string; status: string }
    | undefined;
  if (!warehouse || warehouse.status !== "active") {
    throw new Error("Warehouse not found");
  }

  if (location === "WAREHOUSE") {
    const stock = db
      .prepare(
        `select quantity_available as available
         from inventory_stock
         where tenant_id = @tenantId and product_sku_id = @productSkuId
           and warehouse_id = @warehouseId`,
      )
      .get({
        tenantId: DEMO_STORE_TENANT_ID,
        productSkuId,
        warehouseId,
      }) as { available: number } | undefined;
    const available = Number(stock?.available ?? 0);
    if (!stock) {
      throw new Error("No warehouse stock for this SKU");
    }
    if (quantity > available) {
      throw new Error(
        `Quantity exceeds warehouse stock: requested ${quantity}, available ${available}`,
      );
    }
    applyStockDeltaLocal(productSkuId, warehouseId, -quantity);
  } else {
    const floorQty = getInventoryOutBalanceQtyLocal(warehouseId, productSkuId);
    if (quantity > floorQty) {
      throw new Error(
        `Quantity exceeds floor stock: requested ${quantity}, available ${floorQty}`,
      );
    }
  }

  const createdAt = isoDate(payload.createdAt, new Date().toISOString());
  const skuCode = String(payload.sku ?? sku.sku ?? "");
  const variantName = String(payload.variantName ?? sku.variantName ?? "");
  const warehouseName = String(payload.warehouseName ?? warehouse.name ?? "");
  upsertInventoryAdjustmentLocal({
    id: entityId,
    warehouseId,
    warehouseName,
    productSkuId,
    sku: skuCode,
    variantName,
    location,
    quantity,
    reason,
    createdByUserId:
      typeof payload.createdByUserId === "string"
        ? payload.createdByUserId
        : null,
    approvedByUserId:
      typeof payload.approvedByUserId === "string"
        ? payload.approvedByUserId
        : null,
    createdAt,
  });

  upsertInventoryMovementLocal({
    id: entityId,
    productSkuId,
    sku: skuCode,
    variantName,
    warehouseId,
    warehouseName,
    movementType: "STOCK_ADJUSTMENT",
    quantity,
    referenceType: "inventory_adjustment",
    referenceId: entityId,
    reason: INVENTORY_ADJUSTMENT_REASON_LABELS[reason],
    createdAt,
  });

  if (location === "FLOOR") {
    rebuildInventoryOutBalanceFromDocumentsLocal();
  }
}

export function listInventoryAdjustmentsLocal(): InventoryAdjustmentDetail[] {
  const db = getLocalDb();
  const rows = db
    .prepare(
      `select
         a.id,
         a.warehouse_id as warehouseId,
         w.name as warehouseName,
         a.product_sku_id as productSkuId,
         s.sku,
         s.variant_name as variantName,
         a.location,
         a.quantity,
         a.reason,
         a.created_by_user_id as createdByUserId,
         a.approved_by_user_id as approvedByUserId,
         a.created_at as createdAt
       from inventory_adjustments a
       left join warehouses w on w.id = a.warehouse_id
       left join product_skus s on s.id = a.product_sku_id
       where a.tenant_id = ?
       order by a.created_at asc`,
    )
    .all(DEMO_STORE_TENANT_ID) as Array<Record<string, unknown>>;
  return rows.map(mapRow);
}
