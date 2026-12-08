import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DEMO_STORE_TENANT_ID } from "@blackbox/shared";
import { getRequestTenant } from "../../common/request-tenant";

/**
 * Inventory tenant scope: JWT ALS when present, otherwise DEV_TENANT_ID.
 */
@Injectable()
export class FixedTenantContext implements OnModuleInit {
  private readonly logger = new Logger(FixedTenantContext.name);

  constructor(private readonly config: ConfigService) {}

  private devTenantFallback(): string {
    return (
      this.config.get<string>("DEV_TENANT_ID")?.trim() || DEMO_STORE_TENANT_ID
    );
  }

  get tenantId(): string {
    const fromJwt = getRequestTenant()?.tenantId;
    const resolved = fromJwt ?? this.devTenantFallback();
    return resolved;
  }

  get deviceId(): string | null {
    return getRequestTenant()?.deviceId ?? null;
  }

  onModuleInit(): void {
    this.logger.log(
      `Inventory tenant fallback=${this.devTenantFallback()} (JWT overrides when present)`,
    );
  }
}
