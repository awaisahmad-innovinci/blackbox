import { BadRequestException, NotFoundException } from "@nestjs/common";
import type {
  InventoryAdjustmentDetail,
  InventoryAdjustmentLocation,
  InventoryAdjustmentReason,
} from "@blackbox/shared";
import {
  INVENTORY_ADJUSTMENT_REASON_LABELS,
  isInventoryAdjustmentLocation,
  isInventoryAdjustmentReason,
} from "@blackbox/shared";
import type { EntityManager } from "typeorm";
import {
  InventoryAdjustment,
  InventoryMovement,
  InventoryStock,
  ProductSku,
  Warehouse,
} from "../../db/entities";
import { getInventoryOutBalanceQty } from "../inventory-out/inventory-out-balance";
import { rebuildInventoryOutBalanceFromDocuments } from "../inventory-out/inventory-out-balance-rebuild";

function toNum(value: string | number | null | undefined): number {
  if (value == null || value === "") return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function toInventoryAdjustmentDetail(
  row: InventoryAdjustment,
): InventoryAdjustmentDetail {
  return {
    id: row.id,
    warehouseId: row.warehouseId,
    warehouseName: row.warehouse?.name ?? "",
    productSkuId: row.productSkuId,
    sku: row.productSku?.sku ?? "",
    variantName: row.productSku?.variantName ?? "",
    location: row.location as InventoryAdjustmentLocation,
    quantity: toNum(row.quantity),
    reason: row.reason as InventoryAdjustmentReason,
    createdByUserId: row.createdByUserId,
    approvedByUserId: row.approvedByUserId,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function applyInventoryAdjustment(
  manager: EntityManager,
  tenantId: string,
  input: {
    id: string;
    warehouseId: string;
    productSkuId: string;
    location: string;
    quantity: number;
    reason: string;
    createdByUserId?: string | null;
    approvedByUserId?: string | null;
    createdAt?: string | Date | null;
    deduct: boolean;
  },
): Promise<InventoryAdjustment> {
  const existing = await manager.findOne(InventoryAdjustment, {
    where: { id: input.id, tenantId },
    relations: { warehouse: true, productSku: true },
  });
  if (existing) return existing;

  if (!isInventoryAdjustmentLocation(input.location)) {
    throw new BadRequestException("Choose warehouse or floor");
  }
  if (!isInventoryAdjustmentReason(input.reason)) {
    throw new BadRequestException("Choose Lost or Stolen");
  }
  const quantity = round4(Number(input.quantity));
  if (!(quantity > 0)) {
    throw new BadRequestException("Quantity must be greater than zero");
  }

  const sku = await manager.findOne(ProductSku, {
    where: { id: input.productSkuId, tenantId },
  });
  if (!sku) throw new NotFoundException("SKU not found");
  if (!sku.trackInventory) {
    throw new BadRequestException("This SKU does not track inventory");
  }

  const warehouse = await manager.findOne(Warehouse, {
    where: { id: input.warehouseId, tenantId },
  });
  if (!warehouse || warehouse.status !== "active") {
    throw new BadRequestException("Warehouse not found");
  }

  if (input.deduct) {
    if (input.location === "WAREHOUSE") {
      const stock = await manager.findOne(InventoryStock, {
        where: {
          tenantId,
          productSkuId: sku.id,
          warehouseId: warehouse.id,
        },
      });
      const available = toNum(stock?.quantityAvailable);
      if (quantity > available) {
        throw new BadRequestException(
          `Quantity exceeds warehouse stock: requested ${quantity}, available ${available}`,
        );
      }
      if (!stock) {
        throw new BadRequestException("No warehouse stock for this SKU");
      }
      const onHand = round4(toNum(stock.quantityOnHand) - quantity);
      const reserved = toNum(stock.quantityReserved);
      stock.quantityOnHand = String(onHand);
      stock.quantityAvailable = String(round4(onHand - reserved));
      await manager.save(stock);
    } else {
      const floorQty = await getInventoryOutBalanceQty(
        manager,
        tenantId,
        warehouse.id,
        sku.id,
      );
      if (quantity > floorQty) {
        throw new BadRequestException(
          `Quantity exceeds floor stock: requested ${quantity}, available ${floorQty}`,
        );
      }
    }
  }

  const createdAt = input.createdAt ? new Date(input.createdAt) : new Date();
  const saved = await manager.save(
    manager.create(InventoryAdjustment, {
      id: input.id,
      tenantId,
      warehouseId: warehouse.id,
      productSkuId: sku.id,
      location: input.location,
      quantity: String(quantity),
      reason: input.reason,
      createdByUserId: input.createdByUserId ?? null,
      approvedByUserId: input.approvedByUserId ?? null,
      createdAt,
    }),
  );

  const existingMovement = await manager.findOne(InventoryMovement, {
    where: { id: input.id, tenantId },
  });
  if (!existingMovement) {
    await manager.save(
      manager.create(InventoryMovement, {
        id: input.id,
        tenantId,
        productSkuId: sku.id,
        warehouseId: warehouse.id,
        movementType: "STOCK_ADJUSTMENT",
        quantity: String(quantity),
        referenceType: "inventory_adjustment",
        referenceId: input.id,
        reason: INVENTORY_ADJUSTMENT_REASON_LABELS[input.reason],
        createdAt,
      }),
    );
  }

  if (input.deduct && input.location === "FLOOR") {
    await rebuildInventoryOutBalanceFromDocuments(manager, tenantId);
  }

  saved.warehouse = warehouse;
  saved.productSku = sku;
  return saved;
}

export async function upsertInventoryAdjustmentRow(
  manager: EntityManager,
  tenantId: string,
  input: {
    id: string;
    warehouseId: string;
    productSkuId: string;
    location: string;
    quantity: number;
    reason: string;
    createdByUserId?: string | null;
    approvedByUserId?: string | null;
    createdAt?: string | Date | null;
  },
): Promise<void> {
  await applyInventoryAdjustment(manager, tenantId, {
    ...input,
    deduct: false,
  });
}
