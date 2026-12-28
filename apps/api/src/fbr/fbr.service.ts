import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import {
  DEFAULT_FBR_SCENARIO_ID,
  DEFAULT_SALE_CUSTOMER_NAME,
  FBR_FORCED_SCENARIO_SALE_TYPE,
  FBR_PRODUCTION_POST_URL,
  FBR_REDUCED_RATE_SALE_TYPE,
  FBR_REDUCED_RATE_SRO_ITEM_SERIAL_NO,
  FBR_REDUCED_RATE_SRO_SCHEDULE_NO,
  FBR_SANDBOX_BUYER_NAME,
  FBR_SANDBOX_BUYER_NTN,
  FBR_SANDBOX_REGISTERED_BUYER_NTN,
  FBR_SANDBOX_POST_URL,
  FBR_STANDARD_SALE_TYPE,
  FBR_THIRD_SCHEDULE_SALE_TYPE,
  FBR_UOM_NUMBERS,
  normalizeHsCode,
  type SaleDetail,
} from "@blackbox/shared";
import { Repository } from "typeorm";
import { getRequestTenant, requestTenantAls } from "../common/request-tenant";
import { ProductSku, Sale, SaleLine, Tenant } from "../db/entities";
import { SalesService } from "../sales/sales.service";
import { SyncService } from "../sync/sync.service";

type FbrItemStatus = {
  statusCode?: string;
  status?: string;
  error?: string;
  errorCode?: string;
};

type FbrPostResponse = {
  invoiceNumber?: string;
  validationResponse?: {
    statusCode?: string;
    status?: string;
    error?: string;
    errorCode?: string;
    invoiceStatuses?: FbrItemStatus[] | null;
  };
};

function money(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatRate(percent: number): string {
  const rounded = Math.round(percent * 10000) / 10000;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : String(rounded)}%`;
}

function invoiceDateKarachi(iso: Date | null): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(iso ?? new Date());
}

const FBR_HS_UOM_URL = "https://gw.fbr.gov.pk/pdi/v2/HS_UOM";
/**
 * FBR sandbox scenario per sale type (sandbox only; production sends none).
 * FBR accepts mixed standard + 3rd Schedule bills under SN026, and 3rd-Schedule-only bills only under SN027.
 */
const SANDBOX_SCENARIO_BY_SALE_TYPE: Record<string, string> = {
  [FBR_STANDARD_SALE_TYPE]: "SN026",
  [FBR_THIRD_SCHEDULE_SALE_TYPE]: "SN027",
  [FBR_REDUCED_RATE_SALE_TYPE]: "SN028",
};

/**
 * Settings scenario SN001 / SN002 / SN008 forces that scenario (sandbox certification tests).
 * Otherwise: any standard item -> its scenario; else the one scenario all items share; else the Settings value.
 */
function sandboxScenario(saleTypes: string[], fallback: string): string {
  if (FBR_FORCED_SCENARIO_SALE_TYPE[fallback]) return fallback;
  if (saleTypes.includes(FBR_STANDARD_SALE_TYPE)) {
    return SANDBOX_SCENARIO_BY_SALE_TYPE[FBR_STANDARD_SALE_TYPE] ?? fallback;
  }
  const mapped = new Set(saleTypes.map((t) => SANDBOX_SCENARIO_BY_SALE_TYPE[t]));
  const [only] = mapped;
  return mapped.size === 1 && only ? only : fallback;
}

function clip(value: string, max = 500): string {
  const trimmed = value.trim();
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max);
}

@Injectable()
export class FbrService {
  private readonly logger = new Logger(FbrService.name);
  /** Unit FBR wants per HS code (from FBR's HS_UOM reference); asked once per code. */
  // ponytail: in-memory per process, fine for ~200 codes; persist if restarts make lookups slow.
  private readonly uomByHsCode = new Map<string, string>();

  constructor(
    @InjectRepository(Sale) private readonly sales: Repository<Sale>,
    @InjectRepository(SaleLine) private readonly saleLines: Repository<SaleLine>,
    @InjectRepository(Tenant) private readonly tenants: Repository<Tenant>,
    @InjectRepository(ProductSku) private readonly skus: Repository<ProductSku>,
    private readonly sync: SyncService,
    @Inject(forwardRef(() => SalesService))
    private readonly salesService: SalesService,
  ) {}

  async submitSale(
    saleId: string,
    incoming?: Record<string, unknown>,
  ): Promise<SaleDetail> {
    const startedAt = Date.now();
    const tenantId = getRequestTenant()?.tenantId;
    if (!tenantId) {
      throw new BadRequestException("Tenant is required");
    }

    let sale = await this.sales.findOne({
      where: { id: saleId, tenantId },
    });
    if (!sale && incoming && Object.keys(incoming).length > 0) {
      await this.sync.upsertPostedSale(tenantId, saleId, incoming);
      sale = await this.sales.findOne({
        where: { id: saleId, tenantId },
      });
    }
    if (!sale) throw new NotFoundException("Sale not found");
    if (sale.status !== "POSTED") {
      throw new BadRequestException("Only a posted sale can be sent to FBR");
    }
    if (sale.fbrStatus === "submitted" && sale.fbrInvoiceNumber) {
      return this.salesService.getById(saleId);
    }
    if (sale.fbrStatus === "excluded") {
      return this.salesService.getById(saleId);
    }

    const tenant = await this.tenants.findOne({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException("Tenant not found");
    if (!tenant.fbrEnabled) {
      return this.salesService.getById(saleId);
    }

    const configError = this.configError(tenant);
    if (configError) {
      await this.markFailed(sale, configError, tenant.fbrSellerNtn);
      return this.publishAndLoad(saleId);
    }

    const lines = await this.saleLines.find({
      where: { saleId, tenantId },
      relations: { productSku: { product: true } },
      order: { createdAt: "ASC" },
    });
    const lineError = await this.snapshotHsCodes(tenantId, lines);
    if (lineError) {
      await this.markFailed(sale, lineError, tenant.fbrSellerNtn);
      return this.publishAndLoad(saleId);
    }

    if (lines.length === 0) {
      await this.markFailed(
        sale,
        "Sale has no items on the server yet — it will be re-sent after the till syncs.",
        tenant.fbrSellerNtn,
      );
      return this.publishAndLoad(saleId);
    }

    const scenarioError = this.forcedScenarioError(tenant, lines);
    if (scenarioError) {
      await this.markFailed(sale, scenarioError, tenant.fbrSellerNtn);
      return this.publishAndLoad(saleId);
    }

    const uoms = await this.unitsFor(lines, tenant.fbrToken!.trim());
    const payload = this.buildPayload(sale, lines, tenant, uoms);
    const url =
      tenant.fbrEnvironment === "production"
        ? FBR_PRODUCTION_POST_URL
        : FBR_SANDBOX_POST_URL;
    try {
      const invoiceNumber = await this.postInvoice(
        url,
        tenant.fbrToken!.trim(),
        payload,
      );
      this.logger.log(
        `FBR invoice ok: sale ${sale.saleNumber} -> ${invoiceNumber} (${Date.now() - startedAt} ms)`,
      );
      await this.saveSale(sale, {
        fbrInvoiceNumber: invoiceNumber,
        fbrStatus: "submitted",
        fbrError: null,
        fbrSubmittedAt: new Date(),
        fbrSellerNtn: tenant.fbrSellerNtn,
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : "FBR rejected the invoice";
      // Railway logs: what we sent (no token) and why FBR refused it.
      this.logger.error(
        `FBR invoice failed: sale ${sale.saleNumber} (${url}, ${Date.now() - startedAt} ms): ${message}\n` +
          `scenario: ${String(payload.scenarioId ?? "none (production)")}, items sent: ${JSON.stringify(payload.items)}`,
      );
      await this.markFailed(sale, clip(message), tenant.fbrSellerNtn);
    }

    return this.publishAndLoad(saleId);
  }

  private configError(tenant: Tenant): string | null {
    if (!tenant.fbrToken?.trim()) {
      return "FBR is not configured. Add the sandbox token in Settings.";
    }
    if (!tenant.fbrSellerNtn?.trim()) {
      return "Seller NTN is required before an FBR invoice can be issued.";
    }
    if (!tenant.fbrSellerProvince?.trim()) {
      return "Seller province is required before an FBR invoice can be issued.";
    }
    if (!tenant.fbrSellerAddress?.trim()) {
      return "Seller address is required before an FBR invoice can be issued.";
    }
    return null;
  }

  /** A forced sandbox test scenario only fits bills whose items all have its sale type. */
  private forcedScenarioError(tenant: Tenant, lines: SaleLine[]): string | null {
    if (tenant.fbrEnvironment === "production") return null;
    const scenario = tenant.fbrScenarioId?.trim() ?? "";
    const required = FBR_FORCED_SCENARIO_SALE_TYPE[scenario];
    if (!required) return null;
    const wrong = lines.some(
      (line) => (line.productSku?.saleType?.trim() || FBR_STANDARD_SALE_TYPE) !== required,
    );
    return wrong
      ? `${scenario} test: the bill must have only "${required}" items. Change the sandbox scenario in Settings or the items.`
      : null;
  }

  private async snapshotHsCodes(
    tenantId: string,
    lines: SaleLine[],
  ): Promise<string | null> {
    const missing: string[] = [];
    for (const line of lines) {
      if (line.hsCode?.trim()) continue;
      const sku =
        line.productSku ??
        (await this.skus.findOne({
          where: { id: line.productSkuId, tenantId },
        }));
      const hsCode = sku?.hsCode?.trim() || null;
      if (!hsCode) {
        missing.push(sku?.sku || line.productSkuId);
        continue;
      }
      line.hsCode = hsCode;
      await this.saleLines.update({ id: line.id, tenantId }, { hsCode });
    }
    if (missing.length === 0) return null;
    return `Add an HS code before FBR can invoice: ${missing.join(", ")}`;
  }

  /** FBR rejects (0099) a unit that does not match the HS code, so ask FBR which unit each code uses. */
  private async unitsFor(
    lines: SaleLine[],
    token: string,
  ): Promise<Map<string, string>> {
    const codes = new Set(
      lines.map((line) => normalizeHsCode(line.hsCode)).filter(Boolean) as string[],
    );
    for (const code of codes) {
      if (this.uomByHsCode.has(code)) continue;
      try {
        const response = await fetch(
          `${FBR_HS_UOM_URL}?hs_code=${encodeURIComponent(code)}&annexure_id=3`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(8_000),
          },
        );
        const units = (await response.json()) as { description?: string }[];
        const names = Array.isArray(units)
          ? units.map((u) => u.description?.trim() ?? "").filter(Boolean)
          : [];
        const unit = names.includes(FBR_UOM_NUMBERS) ? FBR_UOM_NUMBERS : names[0];
        if (unit) this.uomByHsCode.set(code, unit);
      } catch (error: unknown) {
        this.logger.warn(
          `FBR unit lookup failed for HS ${code}; sending "${FBR_UOM_NUMBERS}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return this.uomByHsCode;
  }

  private buildPayload(
    sale: Sale,
    lines: SaleLine[],
    tenant: Tenant,
    uoms: Map<string, string>,
  ): Record<string, unknown> {
    const sandbox = tenant.fbrEnvironment !== "production";
    const customerName = sale.customerName?.trim() || DEFAULT_SALE_CUSTOMER_NAME;
    const sellerProvince = tenant.fbrSellerProvince!.trim();
    const sellerAddress = tenant.fbrSellerAddress!.trim();

    const items = lines.map((line) => {
      const inclusive = Number(line.lineTotal ?? 0);
      const ratePercent = Math.max(0, Number(line.gstPercent ?? 0) || 0);
      // FBR checks tax = sent value x rate, so work the tax out from the rounded value.
      const valueSalesExcludingST = money(inclusive / (1 + ratePercent / 100));
      const salesTaxApplicable = money(valueSalesExcludingST * (ratePercent / 100));
      const saleType =
        line.productSku?.saleType?.trim() || FBR_STANDARD_SALE_TYPE;
      const reduced = saleType === FBR_REDUCED_RATE_SALE_TYPE;
      const hsCode = normalizeHsCode(line.hsCode) ?? line.hsCode;
      const paidQty = Number(line.quantity ?? 0);
      const focQty = Number(line.focQuantity ?? 0);
      const quantity = paidQty > 0 ? paidQty : focQty;
      const productName = line.productSku?.product?.name?.trim() || "";
      const variant = line.productSku?.variantName?.trim() || "";
      const description =
        [productName, variant].filter(Boolean).join(" ") ||
        line.productSku?.sku ||
        "Item";
      return {
        hsCode,
        productDescription: clip(description, 150),
        rate: formatRate(Number(line.gstPercent ?? 0)),
        uoM: (hsCode && uoms.get(hsCode)) || FBR_UOM_NUMBERS,
        quantity,
        totalValues: money(valueSalesExcludingST + salesTaxApplicable),
        valueSalesExcludingST,
        // 3rd Schedule tax is worked out on the retail value; 0 makes FBR's check fail.
        fixedNotifiedValueOrRetailPrice:
          saleType === FBR_THIRD_SCHEDULE_SALE_TYPE ? valueSalesExcludingST : 0,
        salesTaxApplicable,
        salesTaxWithheldAtSource: 0,
        // FBR 0091: extra tax must be empty (not 0) on reduced-rate lines.
        extraTax: reduced ? "" : 0,
        furtherTax: 0,
        // Reduced-rate goods must name their SRO (FBR error 0077); others send none.
        sroScheduleNo: reduced ? FBR_REDUCED_RATE_SRO_SCHEDULE_NO : "",
        fedPayable: 0,
        discount: 0,
        saleType,
        sroItemSerialNo: reduced ? FBR_REDUCED_RATE_SRO_ITEM_SERIAL_NO : "",
      };
    });

    const scenarioId = sandbox
      ? sandboxScenario(
          items.map((i) => i.saleType),
          tenant.fbrScenarioId?.trim() || DEFAULT_FBR_SCENARIO_ID,
        )
      : null;
    const registeredBuyer = scenarioId === "SN001";

    return {
      invoiceType: "Sale Invoice",
      invoiceDate: invoiceDateKarachi(sale.postedAt),
      sellerNTNCNIC: tenant.fbrSellerNtn!.trim(),
      sellerBusinessName: tenant.name,
      sellerProvince,
      sellerAddress,
      buyerNTNCNIC: !sandbox ? "" : registeredBuyer ? FBR_SANDBOX_REGISTERED_BUYER_NTN : FBR_SANDBOX_BUYER_NTN,
      buyerBusinessName: sandbox ? FBR_SANDBOX_BUYER_NAME : customerName,
      buyerProvince: sellerProvince,
      buyerAddress: sellerAddress,
      // SN001 is the only scenario sold to a registered buyer; everything else (and production) is a walk-in customer.
      buyerRegistrationType: registeredBuyer ? "Registered" : "Unregistered",
      invoiceRefNo: "",
      ...(scenarioId ? { scenarioId } : {}),
      items,
    };
  }

  private async postInvoice(
    url: string,
    token: string,
    payload: Record<string, unknown>,
  ): Promise<string> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8_000),
      });
    } catch (error: unknown) {
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      if (timedOut) throw new Error("FBR did not respond in time");
      const message = error instanceof Error ? error.message : "network error";
      throw new Error(`Could not reach FBR (${message})`);
    }

    const text = await response.text();
    let body: FbrPostResponse = {};
    if (text.trim()) {
      try {
        body = JSON.parse(text) as FbrPostResponse;
      } catch {
        // FBR sends an HTML/text error page here; keep what it said.
        this.logger.error(
          `FBR non-JSON reply (HTTP ${response.status}): ${text.slice(0, 1500)}`,
        );
        const said = text
          .replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 200);
        throw new Error(
          `${response.ok ? "FBR returned a response that was not JSON" : `FBR request failed (${response.status})`}${said ? `: ${said}` : ""}`,
        );
      }
    }

    const validation = body.validationResponse;
    const headerOk =
      validation?.statusCode === "00" &&
      validation.status?.toLowerCase() === "valid";
    const itemError = (validation?.invoiceStatuses ?? []).find(
      (item) => item.status?.toLowerCase() !== "valid",
    );
    const invoiceNumber = body.invoiceNumber?.trim() ?? "";
    if (response.ok && headerOk && !itemError && invoiceNumber) {
      return invoiceNumber;
    }

    this.logger.error(
      `FBR rejected invoice (HTTP ${response.status}): ${text.slice(0, 1500)}`,
    );
    const detail =
      itemError?.error ||
      validation?.error ||
      (text.trim() ? text.trim().slice(0, 400) : `FBR request failed (${response.status})`);
    throw new Error(detail);
  }

  private async markFailed(
    sale: Sale,
    message: string,
    sellerNtn: string | null,
  ): Promise<void> {
    await this.saveSale(sale, {
      fbrStatus: "failed",
      fbrError: clip(message),
      fbrSubmittedAt: new Date(),
      fbrSellerNtn: sellerNtn,
    });
  }

  private async saveSale(
    sale: Sale,
    fields: Partial<
      Pick<
        Sale,
        | "fbrInvoiceNumber"
        | "fbrStatus"
        | "fbrError"
        | "fbrSubmittedAt"
        | "fbrSellerNtn"
      >
    >,
  ): Promise<void> {
    Object.assign(sale, fields);
    const current = getRequestTenant();
    if (!current) {
      await this.sales.save(sale);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      requestTenantAls.run({ ...current, skipSyncPublish: true }, () => {
        this.sales.save(sale).then(() => resolve(), reject);
      });
    });
  }

  private async publishAndLoad(saleId: string): Promise<SaleDetail> {
    const detail = await this.salesService.getById(saleId);
    await this.sync.publishFromRest({
      entityType: "sale",
      entityId: saleId,
      operation: "UPSERT",
      payload: { ...detail } as Record<string, unknown>,
    });
    return detail;
  }
}
