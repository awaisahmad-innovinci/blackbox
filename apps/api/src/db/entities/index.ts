import { DeviceUser } from "./device-user.entity";
import { Device } from "./device.entity";
import { Location } from "./location.entity";
import { Permission } from "./permission.entity";
import { RefreshToken } from "./refresh-token.entity";
import { RolePermission } from "./role-permission.entity";
import { Role } from "./role.entity";
import { SyncChange } from "./sync-change.entity";
import { SyncConflict } from "./sync-conflict.entity";
import { SyncCursor } from "./sync-cursor.entity";
import { Tenant } from "./tenant.entity";
import { UserRole } from "./user-role.entity";
import { User } from "./user.entity";
import { Category } from "./category.entity";
import { Brand } from "./brand.entity";
import { Unit } from "./unit.entity";
import { Product } from "./product.entity";
import { ProductSku } from "./product-sku.entity";
import { ProductSkuBarcode } from "./product-sku-barcode.entity";
import { VendorGroup } from "./vendor-group.entity";
import { Vendor } from "./vendor.entity";
import { VendorContact } from "./vendor-contact.entity";
import { VendorSku } from "./vendor-sku.entity";
import { Warehouse } from "./warehouse.entity";
import { InventoryStock } from "./inventory-stock.entity";
import { InventoryMovement } from "./inventory-movement.entity";
import { InventoryAdjustment } from "./inventory-adjustment.entity";
import { PurchaseOrder } from "./purchase-order.entity";
import { PurchaseOrderItem } from "./purchase-order-item.entity";
import { GoodsReceipt } from "./goods-receipt.entity";
import { GoodsReceiptItem } from "./goods-receipt-item.entity";
import { InventoryOut } from "./inventory-out.entity";
import { InventoryOutItem } from "./inventory-out-item.entity";
import { InventoryOutLine } from "./inventory-out-line.entity";
import { InventoryOutReturn } from "./inventory-out-return.entity";
import { InventoryOutReturnItem } from "./inventory-out-return-item.entity";
import { SaleReturn } from "./sale-return.entity";
import { SaleReturnLine } from "./sale-return-line.entity";
import { Sale } from "./sale.entity";
import { SaleLine } from "./sale-line.entity";
import { SalePayment } from "./sale-payment.entity";
import { TillSession } from "./till-session.entity";
import { TillWithdrawal } from "./till-withdrawal.entity";
import { TillCashInjection } from "./till-cash-injection.entity";
import { ActivityLog } from "./activity-log.entity";
import { VendorLedgerEntry } from "./vendor-ledger-entry.entity";
import { CashExpense } from "./cash-expense.entity";
import { OwnerCashEntry } from "./owner-cash-entry.entity";
import { ManagerDrawerOpening } from "./manager-drawer-opening.entity";
import { ManagerDrawerSubmission } from "./manager-drawer-submission.entity";
import { VendorReturn } from "./vendor-return.entity";
import { VendorReturnItem } from "./vendor-return-item.entity";
import { EmailVerificationCode } from "./email-verification-code.entity";
import { PasswordResetCode } from "./password-reset-code.entity";
import { UserTotp } from "./user-totp.entity";

export const entities = [
  Tenant,
  Permission,
  Role,
  User,
  RolePermission,
  UserRole,
  Device,
  DeviceUser,
  RefreshToken,
  SyncCursor,
  SyncChange,
  SyncConflict,
  Location,
  Category,
  Brand,
  Unit,
  Product,
  ProductSku,
  ProductSkuBarcode,
  VendorGroup,
  Vendor,
  VendorContact,
  VendorSku,
  Warehouse,
  InventoryStock,
  InventoryMovement,
  InventoryAdjustment,
  PurchaseOrder,
  PurchaseOrderItem,
  GoodsReceipt,
  GoodsReceiptItem,
  InventoryOut,
  InventoryOutItem,
  InventoryOutLine,
  InventoryOutReturn,
  InventoryOutReturnItem,
  Sale,
  SaleLine,
  SalePayment,
  SaleReturn,
  SaleReturnLine,
  TillSession,
  TillWithdrawal,
  TillCashInjection,
  CashExpense,
  OwnerCashEntry,
  ManagerDrawerOpening,
  ManagerDrawerSubmission,
  ActivityLog,
  VendorLedgerEntry,
  VendorReturn,
  VendorReturnItem,
  PasswordResetCode,
  EmailVerificationCode,
  UserTotp,
] as const;

export {
  Tenant,
  Permission,
  Role,
  User,
  RolePermission,
  UserRole,
  Device,
  DeviceUser,
  RefreshToken,
  SyncCursor,
  SyncChange,
  SyncConflict,
  Location,
  Category,
  Brand,
  Unit,
  Product,
  ProductSku,
  ProductSkuBarcode,
  VendorGroup,
  Vendor,
  VendorContact,
  VendorSku,
  Warehouse,
  InventoryStock,
  InventoryMovement,
  InventoryAdjustment,
  PurchaseOrder,
  PurchaseOrderItem,
  GoodsReceipt,
  GoodsReceiptItem,
  InventoryOut,
  InventoryOutItem,
  InventoryOutLine,
  InventoryOutReturn,
  InventoryOutReturnItem,
  Sale,
  SaleLine,
  SalePayment,
  SaleReturn,
  SaleReturnLine,
  TillSession,
  TillWithdrawal,
  TillCashInjection,
  CashExpense,
  OwnerCashEntry,
  ManagerDrawerOpening,
  ManagerDrawerSubmission,
  ActivityLog,
  VendorLedgerEntry,
  VendorReturn,
  VendorReturnItem,
  PasswordResetCode,
  EmailVerificationCode,
  UserTotp,
};
