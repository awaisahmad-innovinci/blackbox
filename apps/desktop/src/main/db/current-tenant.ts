import { DEMO_STORE_TENANT_ID as LEGACY_DEMO_STORE_TENANT_ID } from "@blackbox/shared";
import { readIdentity } from "./identity";

export { LEGACY_DEMO_STORE_TENANT_ID };

/**
 * Live binding used by local SQLite modules (same call-site name as before).
 * Always kept in sync with device-identity.json via syncCurrentTenantFromIdentity().
 */
export let DEMO_STORE_TENANT_ID = LEGACY_DEMO_STORE_TENANT_ID;

export function syncCurrentTenantFromIdentity(): string {
  const tenantId = readIdentity()?.tenantId?.trim();
  if (!tenantId) {
    DEMO_STORE_TENANT_ID = LEGACY_DEMO_STORE_TENANT_ID;
    throw new Error("Device identity is not bound");
  }
  DEMO_STORE_TENANT_ID = tenantId;
  return tenantId;
}

export function clearCurrentTenant(): void {
  DEMO_STORE_TENANT_ID = LEGACY_DEMO_STORE_TENANT_ID;
}
