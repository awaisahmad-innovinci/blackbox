import { randomUUID } from "node:crypto";
import { formatMoney, type ActivityLogEventType, type CrudActivityEntity } from "@blackbox/shared";
import type { EntityManager } from "typeorm";
import { getRequestTenant } from "../common/request-tenant";
import {
  ActivityLog,
  Brand,
  Category,
  Device,
  GoodsReceipt,
  InventoryOut,
  InventoryOutReturn,
  Location,
  OwnerCashEntry,
  Product,
  ProductSku,
  ProductSkuBarcode,
  PurchaseOrder,
  Role,
  Sale,
  Tenant,
  Unit,
  User,
  Vendor,
  VendorContact,
  VendorGroup,
  VendorReturn,
  VendorSku,
  Warehouse,
} from "../db/entities";

/**
 * Turns a database save into one plain sentence for the activity log, e.g.
 * "changed the price of Pepsi 500ml from Rs 50 to Rs 60". The caller puts the
 * user's name in front. Returns null when nothing worth logging happened.
 *
 * ponytail: only the changes staff care about (price, name, on/off, delete,
 * password, document status) get their own sentence; any other edit is
 * "edited <thing> <name>". Sales, tills, cash and posted documents already
 * have their own logs and are skipped here so nothing is logged twice.
 */
export type CrudActivity = {
  eventType: ActivityLogEventType;
  summary: string;
  metadata: Record<string, unknown>;
};

type Row = Record<string, unknown>;

const MASTER = new Map<unknown, CrudActivityEntity>([
  [Product, "product"],
  [ProductSku, "product_sku"],
  [ProductSkuBarcode, "product_sku_barcode"],
  [Brand, "brand"],
  [Category, "category"],
  [Unit, "unit"],
  [Warehouse, "warehouse"],
  [Location, "location"],
  [VendorGroup, "vendor_group"],
  [Vendor, "vendor"],
  [VendorContact, "vendor_contact"],
  [VendorSku, "vendor_sku"],
  [PurchaseOrder, "purchase_order"],
  [User, "user"],
  [Role, "role"],
  [Device, "device"],
  [Tenant, "shop"],
]);

/** Word used before the name: "brand Pepsi". Empty = the name says it all ("Pepsi 500ml"). */
const NOUN: Record<CrudActivityEntity, string> = {
  product: "product",
  product_sku: "",
  product_sku_barcode: "barcode",
  brand: "brand",
  category: "category",
  unit: "unit",
  warehouse: "warehouse",
  location: "location",
  vendor_group: "vendor group",
  vendor: "vendor",
  vendor_contact: "vendor contact",
  vendor_sku: "vendor product",
  purchase_order: "purchase order",
  user: "user",
  role: "role",
  device: "device",
  shop: "shop",
};

/** Changes to these alone are not worth a log line. */
const IGNORED = new Set([
  "updatedAt",
  "createdAt",
  "importKey",
  "imagePath",
  "lastSyncAt",
  "lastSyncError",
  "needsFullResync",
  "wipeLocalData",
  "fingerprint",
  "trustedAt",
  "revokedAt",
  "deactivatedAt",
  "barcode", // product_sku.barcode mirrors the barcodes table, logged there
  "subtotal",
  "total",
]);

/** Writes "<signed-in user's name> <summary>" to the activity log, in the caller's transaction. */
export async function writeActivityLog(
  manager: EntityManager,
  eventType: ActivityLogEventType,
  summary: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  const ctx = getRequestTenant();
  if (!ctx?.userId || !ctx.tenantId) return;
  const actor = await manager.findOne(User, { where: { id: ctx.userId } });
  const actorName = actor?.fullName?.trim() || actor?.username || "Someone";
  await manager.save(
    manager.create(ActivityLog, {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      eventType,
      actorUserId: ctx.userId,
      summary: `${actorName} ${summary}`,
      metadata,
    }),
  );
}

const str = (v: unknown): string => (v == null ? "" : String(v).trim());
const money = (v: unknown): string => `Rs ${formatMoney(Number(v ?? 0))}`;

async function skuName(manager: EntityManager, skuId: unknown): Promise<string> {
  if (!skuId) return "a product";
  const sku = await manager.findOne(ProductSku, { where: { id: String(skuId) } });
  if (!sku) return "a product";
  const product = await manager.findOne(Product, { where: { id: sku.productId } });
  return [product?.name, sku.variantName].map(str).filter(Boolean).join(" ") || sku.sku;
}

async function displayName(
  manager: EntityManager,
  entity: CrudActivityEntity,
  row: Row,
): Promise<string> {
  if (entity === "product_sku") {
    const product = row.productId
      ? await manager.findOne(Product, { where: { id: String(row.productId) } })
      : null;
    return [product?.name, row.variantName].map(str).filter(Boolean).join(" ") || str(row.sku);
  }
  if (entity === "purchase_order") return str(row.poNumber);
  if (entity === "user") return str(row.fullName) || str(row.username);
  if (entity === "product_sku_barcode") return str(row.barcode);
  return str(row.name) || str(row.code);
}

function changedFields(changed: string[]): string[] {
  return changed.filter((f) => !IGNORED.has(f));
}

/** Business actions on documents that have no log of their own yet. */
function documentActivity(
  target: unknown,
  kind: "insert" | "update",
  row: Row,
  old: Row | undefined,
): CrudActivity | null {
  const status = str(row.status);
  const statusChanged = kind === "update" && old != null && str(old.status) !== status;
  const meta = { entityId: row.id };
  if (target === Sale && statusChanged && status === "VOID") {
    return {
      eventType: "sale.voided",
      summary: `voided sale ${str(row.saleNumber)} of ${money(row.total)}`,
      metadata: meta,
    };
  }
  if (target === GoodsReceipt) {
    const number = str(row.voucherNumber) || str(row.receiptNumber);
    if (kind === "insert" && status === "DRAFT") {
      return { eventType: "goods_receipt.draft_saved", summary: `saved draft purchase voucher ${number}`, metadata: meta };
    }
    if (statusChanged && status === "CANCELLED") {
      return { eventType: "goods_receipt.cancelled", summary: `cancelled purchase voucher ${number}`, metadata: meta };
    }
  }
  if (target === InventoryOut && statusChanged && status === "CANCELLED") {
    return { eventType: "inventory_out.cancelled", summary: `cancelled inventory out ${str(row.outNumber)}`, metadata: meta };
  }
  if (target === InventoryOutReturn && statusChanged && status === "CANCELLED") {
    return {
      eventType: "inventory_out_return.cancelled",
      summary: `cancelled inventory out return ${str(row.returnNumber)}`,
      metadata: meta,
    };
  }
  if (target === VendorReturn && statusChanged && status === "SETTLED") {
    return {
      eventType: "vendor_return.settled",
      summary: `settled vendor return ${str(row.returnNumber)} of ${money(row.total)}`,
      metadata: meta,
    };
  }
  if (target === OwnerCashEntry && kind === "insert") {
    const note = str(row.note);
    return {
      eventType: "owner_cash.added",
      summary: `added ${money(row.amount)} to owner cash${note ? ` (note: ${note})` : ""}`,
      metadata: { ...meta, amount: Number(row.amount ?? 0) },
    };
  }
  return null;
}

export async function buildCrudActivity(
  manager: EntityManager,
  target: unknown,
  kind: "insert" | "update",
  row: Row,
  old: Row | undefined,
  changed: string[],
): Promise<CrudActivity | null> {
  const doc = documentActivity(target, kind, row, old);
  if (doc) return doc;

  const entity = MASTER.get(target);
  if (!entity) return null;
  const metadata: Record<string, unknown> = { entity, entityId: row.id };
  const ev = (action: "added" | "edited" | "deleted") =>
    `${entity}.${action}` as ActivityLogEventType;
  const noun = NOUN[entity];
  const name = await displayName(manager, entity, row);
  const thing = [noun, name].filter(Boolean).join(" ");

  if (kind === "insert") {
    if (entity === "purchase_order" || entity === "shop") return null; // PO has its own log; shop = sign-up
    if (entity === "product_sku_barcode") {
      return {
        eventType: ev("added"),
        summary: `added barcode ${name} to ${await skuName(manager, row.productSkuId)}`,
        metadata,
      };
    }
    if (entity === "vendor_sku") {
      const vendor = await manager.findOne(Vendor, { where: { id: str(row.vendorId) } });
      return {
        eventType: ev("added"),
        summary: `linked ${await skuName(manager, row.productSkuId)} to vendor ${str(vendor?.name)}`,
        metadata,
      };
    }
    return {
      eventType: ev("added"),
      summary: entity === "product_sku" ? `added ${name}` : `added a new ${thing}`,
      metadata,
    };
  }

  const fields = changedFields(changed);
  if (fields.length === 0 || !old) return null;
  const others = (...handled: string[]) =>
    fields.some((f) => !handled.includes(f)) ? " and edited other details" : "";

  // Delete / restore
  if (fields.includes("deletedAt")) {
    return row.deletedAt
      ? { eventType: ev("deleted"), summary: `deleted ${thing}`, metadata }
      : { eventType: ev("edited"), summary: `restored ${thing}`, metadata };
  }

  // Purchase order status (received statuses come from posting vouchers, which are logged already)
  if (entity === "purchase_order" && fields.includes("status")) {
    if (row.status === "SUBMITTED") {
      return { eventType: "purchase_order.sent", summary: `sent ${thing}`, metadata };
    }
    if (row.status === "CANCELLED") {
      return { eventType: "purchase_order.cancelled", summary: `cancelled ${thing}`, metadata };
    }
    return null;
  }
  if (entity === "purchase_order" && row.status !== "DRAFT") return null;

  // On / off
  if (entity === "device" && fields.includes("status")) {
    if (row.status === "trusted") return { eventType: ev("edited"), summary: `approved ${thing}`, metadata };
    if (row.status === "revoked") return { eventType: ev("edited"), summary: `blocked ${thing}`, metadata };
  }
  if (fields.includes("status") && (row.status === "inactive" || row.status === "active")) {
    if (entity === "product_sku_barcode") {
      return row.status === "inactive"
        ? { eventType: ev("deleted"), summary: `removed barcode ${name} from ${await skuName(manager, row.productSkuId)}`, metadata }
        : { eventType: ev("added"), summary: `added barcode ${name} to ${await skuName(manager, row.productSkuId)}`, metadata };
    }
    const word = row.status === "inactive" ? "switched off" : "switched on";
    return { eventType: ev("edited"), summary: `${word} ${thing}${others("status")}`, metadata };
  }
  if (entity === "user" && fields.includes("isActive")) {
    const word = row.isActive ? "switched on" : "switched off";
    return { eventType: ev("edited"), summary: `${word} ${thing}${others("isActive")}`, metadata };
  }

  // Password (never show the value)
  if (entity === "user" && fields.includes("passwordHash")) {
    return { eventType: ev("edited"), summary: `changed the password of ${name}${others("passwordHash")}`, metadata };
  }

  // Prices
  const priceFields: [string, string][] = entity === "product_sku"
    ? [["sellingPrice", "price"], ["costPrice", "cost"]]
    : entity === "vendor_sku"
      ? [["purchasePrice", "buying price"]]
      : [];
  const price = priceFields.find(([f]) => fields.includes(f));
  if (price) {
    const [field, word] = price;
    let subject = name;
    if (entity === "vendor_sku") {
      const vendor = await manager.findOne(Vendor, { where: { id: str(row.vendorId) } });
      subject = `${await skuName(manager, row.productSkuId)} from ${str(vendor?.name)}`;
    }
    return {
      eventType: "price.changed",
      summary: `changed the ${word} of ${subject} from ${money(old[field])} to ${money(row[field])}${others(field)}`,
      metadata: { ...metadata, from: Number(old[field] ?? 0), to: Number(row[field] ?? 0) },
    };
  }

  // Name
  if (fields.includes("name") && entity !== "shop") {
    const oldThing = [noun, str(old.name)].filter(Boolean).join(" ");
    return {
      eventType: ev("edited"),
      summary: `changed the name of ${oldThing} to ${str(row.name)}${others("name")}`,
      metadata,
    };
  }

  if (entity === "shop") return { eventType: ev("edited"), summary: "changed the shop settings", metadata };
  return { eventType: ev("edited"), summary: `edited ${thing}`, metadata };
}
