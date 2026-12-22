import { businessDateIso } from "./datetime";
import { escapeCsvField } from "./inventory-in-out-report-csv";

/**
 * Store reports (Shehwar #3 + "Sales and Inventory Reports" doc).
 * Every report is gated by permissions the default roles already have (see seeds.ts):
 * Owner: all · Manager: sales + till + low stock · Warehouse Manager: stock + purchases · Cashier: own shift.
 */
export const REPORT_KINDS = [
  "sales-summary",
  "sales-by-product",
  "sales-by-category",
  "sales-by-cashier",
  "sales-by-payment",
  "sales-by-time",
  "returns-discounts",
  "till-closing",
  "profit",
  "stock-value",
  "low-stock",
  "stock-movement",
  "slow-moving",
  "loss-stolen",
  "purchases-by-vendor",
  "my-shift",
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export type ReportGroup = "Sales" | "Money" | "Stock" | "My shift";

export interface ReportDef {
  kind: ReportKind;
  label: string;
  group: ReportGroup;
  /** false = shows the position right now; no dates. */
  period: boolean;
  allowed: (permissions: readonly string[]) => boolean;
}

const has = (p: readonly string[], key: string) => p.includes(key);
const salesRead = (p: readonly string[]) => has(p, "sales.read");
const inventory = (p: readonly string[]) => has(p, "inventory.access");

export const REPORT_DEFS: readonly ReportDef[] = [
  { kind: "sales-summary", label: "Sales summary", group: "Sales", period: true, allowed: salesRead },
  { kind: "sales-by-product", label: "Sales by product", group: "Sales", period: true, allowed: salesRead },
  { kind: "sales-by-category", label: "Sales by category", group: "Sales", period: true, allowed: salesRead },
  { kind: "sales-by-cashier", label: "Sales by cashier", group: "Sales", period: true, allowed: salesRead },
  { kind: "sales-by-payment", label: "Sales by payment method", group: "Sales", period: true, allowed: salesRead },
  { kind: "sales-by-time", label: "Sales by hour / day", group: "Sales", period: true, allowed: salesRead },
  { kind: "returns-discounts", label: "Returns & discounts", group: "Sales", period: true, allowed: salesRead },
  { kind: "till-closing", label: "Till closing", group: "Sales", period: true, allowed: (p) => has(p, "till.manage") },
  // Owner only: the default roles give both permissions to the owner alone.
  { kind: "profit", label: "Profit", group: "Money", period: true, allowed: (p) => salesRead(p) && inventory(p) },
  { kind: "stock-value", label: "Current stock & value", group: "Stock", period: false, allowed: inventory },
  { kind: "low-stock", label: "Low & out of stock", group: "Stock", period: false, allowed: (p) => inventory(p) || salesRead(p) },
  { kind: "stock-movement", label: "Stock movement", group: "Stock", period: true, allowed: inventory },
  { kind: "slow-moving", label: "Slow-moving stock", group: "Stock", period: false, allowed: inventory },
  { kind: "loss-stolen", label: "Loss & stolen", group: "Stock", period: true, allowed: inventory },
  { kind: "purchases-by-vendor", label: "Purchases by vendor", group: "Stock", period: true, allowed: (p) => has(p, "purchasing.access") },
  { kind: "my-shift", label: "My shift today", group: "My shift", period: false, allowed: (p) => has(p, "sales.write") || salesRead(p) },
];

export function reportsForPermissions(permissions: readonly string[]): ReportDef[] {
  return REPORT_DEFS.filter((def) => def.allowed(permissions));
}

export function canViewReport(kind: ReportKind, permissions: readonly string[]): boolean {
  return REPORT_DEFS.some((def) => def.kind === kind && def.allowed(permissions));
}

export type ReportCell = string | number | null;
export type ReportColumnType = "text" | "number" | "money" | "percent";

export interface ReportColumn {
  key: string;
  label: string;
  type: ReportColumnType;
}

export type ReportRow = Record<string, ReportCell>;

export interface ReportResult {
  kind: ReportKind;
  title: string;
  /** Empty for "current" reports. */
  dateFrom: string;
  dateTo: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Total row; null when the report has no amounts to add up. */
  totals: ReportRow | null;
  note?: string;
}

export interface ReportQuery {
  kind: ReportKind;
  dateFrom: string;
  dateTo: string;
  /** my-shift: the signed-in cashier. */
  userId?: string;
  /** sales-by-product: highest (default) or lowest first. */
  sort?: "high" | "low";
  /** sales-by-time. */
  groupBy?: "hour" | "day";
  /** slow-moving: no sale in this many days. */
  days?: 30 | 60 | 90;
}

/** Shown in place of a cost when a product has no cost price (doc rule: never treat it as 0). */
export const COST_MISSING = "Cost missing";

export type ReportPeriodPreset = "today" | "week" | "month" | "range";

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Daily / weekly (Mon–today) / monthly (1st–today) / range, in the store's calendar. */
export function resolveReportPeriod(
  preset: ReportPeriodPreset,
  range?: { dateFrom: string; dateTo: string },
  today: string = businessDateIso(),
): { dateFrom: string; dateTo: string } {
  if (preset === "week") {
    const weekday = new Date(`${today}T00:00:00.000Z`).getUTCDay(); // 0 = Sunday
    return { dateFrom: addDays(today, -((weekday + 6) % 7)), dateTo: today };
  }
  if (preset === "month") return { dateFrom: `${today.slice(0, 8)}01`, dateTo: today };
  if (preset === "range" && range?.dateFrom && range.dateTo) {
    return range.dateFrom <= range.dateTo
      ? { dateFrom: range.dateFrom, dateTo: range.dateTo }
      : { dateFrom: range.dateTo, dateTo: range.dateFrom };
  }
  return { dateFrom: today, dateTo: today };
}

/** Generic CSV (Excel-friendly, BOM for Urdu/special characters). */
export function toCsv(
  columns: readonly { key: string; label: string }[],
  rows: readonly Record<string, unknown>[],
  totals?: Record<string, unknown> | null,
): string {
  const cell = (v: unknown) =>
    escapeCsvField(v == null ? "" : typeof v === "number" ? v : String(v));
  const line = (row: Record<string, unknown>) => columns.map((c) => cell(row[c.key])).join(",");
  const lines = [columns.map((c) => cell(c.label)).join(","), ...rows.map(line)];
  if (totals) lines.push(line(totals));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function reportCsvFilename(result: Pick<ReportResult, "kind" | "dateFrom" | "dateTo">): string {
  const dates = result.dateFrom
    ? result.dateFrom === result.dateTo
      ? `_${result.dateFrom}`
      : `_${result.dateFrom}_to_${result.dateTo}`
    : `_${businessDateIso()}`;
  return `${result.kind}${dates}.csv`;
}
