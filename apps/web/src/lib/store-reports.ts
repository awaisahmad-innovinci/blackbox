import type { ReportQuery, ReportResult } from "@blackbox/shared";
import { apiFetch } from "./api-client";

export type StoreReportFilterOption = { id: string; name: string };

export type StoreReportFilters = {
  products: StoreReportFilterOption[];
  categories: StoreReportFilterOption[];
  cashiers: StoreReportFilterOption[];
  vendors: StoreReportFilterOption[];
};

export function getStoreReportFilters(): Promise<StoreReportFilters> {
  return apiFetch<StoreReportFilters>("/reports/filters");
}

export function getStoreReport(query: ReportQuery): Promise<ReportResult> {
  const params = new URLSearchParams({ kind: query.kind });
  if (query.dateFrom) params.set("dateFrom", query.dateFrom);
  if (query.dateTo) params.set("dateTo", query.dateTo);
  if (query.sort) params.set("sort", query.sort);
  if (query.groupBy) params.set("groupBy", query.groupBy);
  if (query.days) params.set("days", String(query.days));
  if (query.productId) params.set("productId", query.productId);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.cashierId) params.set("cashierId", query.cashierId);
  if (query.vendorId) params.set("vendorId", query.vendorId);
  if (query.entryType) params.set("entryType", query.entryType);
  if (query.stockStatus) params.set("stockStatus", query.stockStatus);
  if (query.lossReason) params.set("lossReason", query.lossReason);
  return apiFetch<ReportResult>(`/reports?${params.toString()}`);
}
