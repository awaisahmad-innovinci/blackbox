export const HS_CODE_PATTERN = /^\d{3,4}\.\d{1,4}$/;

export const HS_CODE_MESSAGE =
  "HS code must look like 804.102, 910.91, 1704.909, or 0101.1212";

export const FBR_ENVIRONMENTS = ["sandbox", "production"] as const;
export type FbrEnvironment = (typeof FBR_ENVIRONMENTS)[number];

export const FBR_INVOICE_STATUSES = [
  "pending",
  "submitted",
  "failed",
  "excluded",
] as const;
export type FbrInvoiceStatus = (typeof FBR_INVOICE_STATUSES)[number];

/** Simple bills use `excluded` and are never sent to FBR. */
export function asFbrInvoiceStatus(value: unknown): FbrInvoiceStatus | null {
  return typeof value === "string" &&
    (FBR_INVOICE_STATUSES as readonly string[]).includes(value)
    ? (value as FbrInvoiceStatus)
    : null;
}

/** Province names accepted by the digital invoicing sample payloads. */
export const FBR_PROVINCES = [
  "Sindh",
  "Punjab",
  "Balochistan",
  "Khyber Pakhtunkhwa",
  "Islamabad Capital Territory",
  "Gilgit-Baltistan",
  "Azad Jammu and Kashmir",
] as const;

export const FBR_SANDBOX_POST_URL =
  "https://gw.fbr.gov.pk/di_data/v1/di/postinvoicedata_sb";
export const FBR_PRODUCTION_POST_URL =
  "https://gw.fbr.gov.pk/di_data/v1/di/postinvoicedata";

export const DEFAULT_FBR_SCENARIO_ID = "SN026";
export const FBR_STANDARD_SALE_TYPE = "Goods at standard rate (default)";
export const FBR_THIRD_SCHEDULE_SALE_TYPE = "3rd Schedule Goods";

export const FBR_REDUCED_RATE_SALE_TYPE = "Goods at Reduced Rate";

export const FBR_SALE_TYPES = [
  FBR_STANDARD_SALE_TYPE,
  FBR_THIRD_SCHEDULE_SALE_TYPE,
  FBR_REDUCED_RATE_SALE_TYPE,
] as const;

export type FbrSaleType = (typeof FBR_SALE_TYPES)[number];

export const FBR_UOM_NUMBERS = "Numbers, pieces, units";

/**
 * Public SN026 sample buyer from the DI scenario spec.
 * Sandbox posts use this shape; it is not a login or token.
 */
export const FBR_SANDBOX_BUYER_NTN = "1000000000078";
export const FBR_SANDBOX_BUYER_NAME = "FERTILIZER MANUFAC IRS NEW";

export function normalizeHsCode(
  value: string | null | undefined,
): string | null {
  const trimmed = value?.replace(/\u00a0/g, " ").trim() ?? "";
  if (!trimmed) return null;
  const compact = trimmed.replace(/[\s\u00a0]+/g, "").replace(/,/g, ".");
  const digitsAndDots = compact.replace(/[^\d.]/g, "");
  if (!digitsAndDots) return null;
  const firstDot = digitsAndDots.indexOf(".");
  const normalized =
    firstDot === -1
      ? digitsAndDots
      : `${digitsAndDots.slice(0, firstDot)}.${digitsAndDots
          .slice(firstDot + 1)
          .replace(/\./g, "")}`;
  // FBR codes are always 1234.5678. Excel drops the zeros (0910.9100 -> 910.91), so put them back.
  const [, head, tail] = /^(\d{3,4})\.(\d{1,4})$/.exec(normalized) ?? [];
  if (head && tail) return `${head.padStart(4, "0")}.${tail.padEnd(4, "0")}`;
  if (/^\d{3,4}$/.test(normalized)) return `${normalized.padStart(4, "0")}.0000`;
  return normalized || null;
}

export function hsCodeError(value: string, required: boolean): string | null {
  const trimmed = value.replace(/\u00a0/g, " ").trim();
  if (!trimmed) return required ? "HS code is required" : null;
  const normalized = normalizeHsCode(value);
  if (!normalized || !HS_CODE_PATTERN.test(normalized)) {
    return HS_CODE_MESSAGE;
  }
  return null;
}

/**
 * Sandbox test scenario (stored in tenants.fbr_scenario_id). SN026 = auto by sale type:
 * standard -> SN026, 3rd Schedule -> SN027, reduced rate -> SN028. The others force that scenario.
 */
export const FBR_SANDBOX_SCENARIOS = [
  { id: "SN026", label: "Auto – retail (SN026 / SN027 / SN028 by sale type)" },
  { id: "SN001", label: "SN001 – Standard rate to registered buyer" },
  { id: "SN002", label: "SN002 – Standard rate to unregistered buyer" },
  { id: "SN008", label: "SN008 – Sale of 3rd Schedule goods" },
] as const;

/** Forced sandbox scenarios and the one sale type every item on the bill must have. */
export const FBR_FORCED_SCENARIO_SALE_TYPE: Record<string, string> = {
  SN001: FBR_STANDARD_SALE_TYPE,
  SN002: FBR_STANDARD_SALE_TYPE,
  SN008: FBR_THIRD_SCHEDULE_SALE_TYPE,
};

/** SN001 buyer: a real sales-tax registered NTN (not ours: FBR 0058 bans self invoicing). Checked Registered + Active via Get_Reg_Type / statl. ponytail: constant, sandbox only. */
export const FBR_SANDBOX_REGISTERED_BUYER_NTN = "4357664";

/** Reduced-rate lines need an SRO (FBR error 0077). ponytail: one value for all reduced items; per-SKU fields if production sells them. */
export const FBR_REDUCED_RATE_SRO_SCHEDULE_NO = "EIGHTH SCHEDULE Table 1";
export const FBR_REDUCED_RATE_SRO_ITEM_SERIAL_NO = "82";
