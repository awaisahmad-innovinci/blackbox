import { Injectable, Logger } from "@nestjs/common";
import {
  DataSource,
  EntitySubscriberInterface,
  EntityTarget,
  EventSubscriber,
  InsertEvent,
  UpdateEvent,
} from "typeorm";
import type { SyncEntityType } from "@blackbox/shared";
import {
  Brand,
  Category,
  GoodsReceipt,
  InventoryAdjustment,
  InventoryMovement,
  InventoryOutReturn,
  Product,
  ProductSku,
  ProductSkuBarcode,
  PurchaseOrder,
  Sale,
  Unit,
  Vendor,
  VendorGroup,
  VendorLedgerEntry,
  CashExpense,
  OwnerCashEntry,
  ManagerDrawerOpening,
  ManagerDrawerSubmission,
  VendorReturn,
  VendorSku,
  Warehouse,
} from "../db/entities";
import { buildCrudActivity, writeActivityLog } from "../activity-log/crud-activity";
import { getRequestTenant } from "../common/request-tenant";
import { SyncService } from "./sync.service";

const ENTITY_TYPES = new Map<EntityTarget<object>, SyncEntityType>([
  [Unit, "unit"],
  [Brand, "brand"],
  [Category, "category"],
  [Warehouse, "warehouse"],
  [VendorGroup, "vendor_group"],
  [Product, "product"],
  [ProductSku, "product_sku"],
  [ProductSkuBarcode, "product_sku_barcode"],
  [Vendor, "vendor"],
  [VendorSku, "vendor_sku"],
  [PurchaseOrder, "purchase_order"],
  [GoodsReceipt, "goods_receipt"],
  [VendorLedgerEntry, "vendor_ledger_entry"],
  [CashExpense, "cash_expense"],
  [OwnerCashEntry, "owner_cash_entry"],
  [ManagerDrawerOpening, "manager_drawer_opening"],
  [ManagerDrawerSubmission, "manager_drawer_submission"],
  [InventoryOutReturn, "inventory_out_return"],
  [InventoryAdjustment, "inventory_adjustment"],
  [Sale, "sale"],
  [VendorReturn, "vendor_return"],
  [InventoryMovement, "inventory_movement"],
]);

@Injectable()
@EventSubscriber()
export class SyncChangeSubscriber implements EntitySubscriberInterface {
  constructor(
    dataSource: DataSource,
    private readonly sync: SyncService,
  ) {
    dataSource.subscribers.push(this);
  }

  afterInsert(event: InsertEvent<object>): Promise<void> | void {
    const target = event.metadata.target;
    if (typeof target !== "function") return;
    void this.publish(event.entity, target, "insert");
    return this.logActivity(event, target, "insert");
  }

  afterUpdate(event: UpdateEvent<object>): Promise<void> | void {
    const target = event.metadata.target;
    if (typeof target !== "function") return;
    void this.publish(event.entity, target, "update");
    return this.logActivity(event, target, "update");
  }

  /**
   * Activity log for every add / edit / delete made by a signed-in user — web, desktop
   * online, and desktop offline changes when they sync (push runs with skipSyncPublish,
   * which only skips publishing). Written in the same transaction as the change.
   */
  private async logActivity(
    event: InsertEvent<object> | UpdateEvent<object>,
    target: EntityTarget<object>,
    kind: "insert" | "update",
  ): Promise<void> {
    const ctx = getRequestTenant();
    if (!ctx?.userId || !ctx.tenantId || !event.entity) return;
    try {
      const changed =
        "updatedColumns" in event
          ? event.updatedColumns.map((c) => c.propertyName)
          : [];
      const old =
        "databaseEntity" in event
          ? (event.databaseEntity as Record<string, unknown> | undefined)
          : undefined;
      const activity = await buildCrudActivity(
        event.manager,
        target,
        kind,
        event.entity as Record<string, unknown>,
        old,
        changed,
      );
      if (!activity) return;
      await writeActivityLog(
        event.manager,
        activity.eventType,
        activity.summary,
        activity.metadata,
      );
    } catch (error: unknown) {
      // Logging must never block the user's change.
      this.logger.warn(`activity log skipped: ${String(error)}`);
    }
  }

  private readonly logger = new Logger(SyncChangeSubscriber.name);

  private async publish(
    entity: object | undefined,
    target: EntityTarget<object>,
    kind: "insert" | "update",
  ): Promise<void> {
    if (getRequestTenant()?.skipSyncPublish) return;
    if (!entity || typeof entity !== "object") return;
    const entityType = ENTITY_TYPES.get(target);
    if (!entityType) return;
    const record = entity as { id?: string; status?: string };
    if (!record.id) return;
    const operation =
      entityType === "inventory_movement"
        ? "EVENT"
        : kind === "update" && record.status === "inactive"
          ? "DELETE"
          : "UPSERT";
    await this.sync.publishFromRest({
      entityType,
      entityId: record.id,
      operation,
      payload: { ...record } as Record<string, unknown>,
    });
  }
}
