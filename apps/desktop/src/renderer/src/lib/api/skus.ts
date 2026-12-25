import type {
  CreateInventoryAdjustmentRequest,
  CreateProductSkuRequest,
  CreateSkuBarcodeRequest,
  InventoryAdjustmentDetail,
  OpeningStockRequest,
  SkuBarcode,
  SkuBarcodeLookupResult,
  SkuDetail,
  SkuSearchResult,
  SkuSupplier,
  UpdateProductSkuRequest,
  WarehouseStockRow,
} from "@blackbox/shared";
import { apiFetch } from "./client";

export const skusApi = {
  search(q?: string, warehouseId?: string): Promise<SkuSearchResult[]> {
    const params = new URLSearchParams();
    if (q?.trim()) params.set("q", q.trim());
    if (warehouseId) params.set("warehouseId", warehouseId);
    const query = params.toString() ? `?${params.toString()}` : "";
    return apiFetch<SkuSearchResult[]>(`/skus${query}`);
  },
  byBarcode(
    barcode: string,
    warehouseId: string,
    options?: { balance?: "stock" | "pos" },
  ): Promise<SkuSearchResult> {
    const params = new URLSearchParams({
      barcode: barcode.trim(),
      warehouseId,
    });
    if (options?.balance === "pos") params.set("balance", "pos");
    return apiFetch<SkuSearchResult>(`/skus/by-barcode?${params.toString()}`);
  },
  lookupByBarcode(barcode: string): Promise<SkuBarcodeLookupResult> {
    const params = new URLSearchParams({ barcode: barcode.trim() });
    return apiFetch<SkuBarcodeLookupResult>(
      `/skus/exists-by-barcode?${params.toString()}`,
    );
  },
  get(id: string): Promise<SkuDetail> {
    return apiFetch<SkuDetail>(`/skus/${id}`);
  },
  update(id: string, body: UpdateProductSkuRequest): Promise<SkuDetail> {
    return apiFetch<SkuDetail>(`/skus/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  },
  deactivate(id: string): Promise<SkuDetail> {
    return apiFetch<SkuDetail>(`/skus/${id}/deactivate`, {
      method: "POST",
    });
  },
  delete(id: string): Promise<SkuDetail> {
    return apiFetch<SkuDetail>(`/skus/${id}/delete`, { method: "POST" });
  },
  restore(id: string): Promise<SkuDetail> {
    return apiFetch<SkuDetail>(`/skus/${id}/restore`, { method: "POST" });
  },
  listInventory(id: string): Promise<WarehouseStockRow[]> {
    return apiFetch<WarehouseStockRow[]>(`/skus/${id}/inventory`);
  },
  addOpeningStock(
    id: string,
    body: OpeningStockRequest,
  ): Promise<WarehouseStockRow> {
    return apiFetch<WarehouseStockRow>(`/skus/${id}/opening-stock`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  adjustStock(
    id: string,
    body: CreateInventoryAdjustmentRequest,
  ): Promise<InventoryAdjustmentDetail> {
    return apiFetch<InventoryAdjustmentDetail>(`/skus/${id}/stock-adjustments`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  listVendors(id: string): Promise<SkuSupplier[]> {
    return apiFetch<SkuSupplier[]>(`/skus/${id}/vendors`);
  },
  listBarcodes(id: string): Promise<SkuBarcode[]> {
    return apiFetch<SkuBarcode[]>(`/skus/${id}/barcodes`);
  },
  addBarcode(id: string, body: CreateSkuBarcodeRequest): Promise<SkuBarcode> {
    return apiFetch<SkuBarcode>(`/skus/${id}/barcodes`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  updateBarcode(
    id: string,
    barcodeId: string,
    body: CreateSkuBarcodeRequest,
  ): Promise<SkuBarcode> {
    return apiFetch<SkuBarcode>(`/skus/${id}/barcodes/${barcodeId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  },
  removeBarcode(id: string, barcodeId: string): Promise<{ ok: true }> {
    return apiFetch<{ ok: true }>(`/skus/${id}/barcodes/${barcodeId}`, {
      method: "DELETE",
    });
  },
};

export type { CreateProductSkuRequest };
