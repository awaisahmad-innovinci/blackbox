/**
 * Phase 1 permission catalog.
 * Authorization must check these keys — never hard-coded role names.
 */
export const PERMISSIONS = [
  "web.access",
  "desktop.access",
  "tenant.settings.read",
  "tenant.settings.write",
  "users.read",
  "users.write",
  "users.deactivate",
  "roles.read",
  "roles.write",
  "permissions.read",
  "devices.read",
  "devices.manage",
  "sync.use",
  "warehouses.read",
  "warehouses.write",
  "inventory.access",
  "inventory.opening.write",
  "inventory.adjust.write",
  "purchasing.access",
  "vendors.access",
  "sales.read",
  "sales.write",
  "sales.non_fbr",
  "sales.void",
  "sales.return",
  "sales.refund",
  "till.read",
  "till.manage",
  "activity.read",
  "tax.reports.read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_DESCRIPTIONS: Record<Permission, string> = {
  "web.access": "Access the web admin application",
  "desktop.access": "Access the desktop application shell",
  "tenant.settings.read": "View tenant settings",
  "tenant.settings.write": "Update tenant settings",
  "users.read": "List and view users",
  "users.write": "Create and update users",
  "users.deactivate": "Deactivate users",
  "roles.read": "List and view roles",
  "roles.write": "Create and update roles and role permissions",
  "permissions.read": "View the permission catalog",
  "devices.read": "List and view devices",
  "devices.manage": "Register, trust, revoke, and manage device associations",
  "sync.use": "Push and pull incremental desktop sync",
  "warehouses.read": "View warehouses",
  "warehouses.write": "Create, update, and deactivate warehouses",
  "inventory.access":
    "Access inventory module (products, brands, stock movements, reports)",
  "inventory.opening.write": "Record opening warehouse quantity",
  "inventory.adjust.write":
    "Write off lost or stolen warehouse or floor quantity",
  "purchasing.access":
    "Access purchasing module (purchase orders, goods receipts)",
  "vendors.access": "Access vendors module (vendors and vendor groups)",
  "sales.read": "View sales bills and receipts",
  "sales.write": "Create and post sales bills",
  "sales.non_fbr": "Post sales as simple bills that are not sent to FBR",
  "sales.void": "Void posted sales bills",
  "sales.return": "Process customer sale returns",
  "sales.refund": "Complete pending customer return refunds at till",
  "till.read": "View own cash till session",
  "till.manage": "Approve, withdraw, and reopen cashier tills",
  "activity.read": "View POS activity and approval log",
  "tax.reports.read": "View tax paid and collected reports",
};

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}
