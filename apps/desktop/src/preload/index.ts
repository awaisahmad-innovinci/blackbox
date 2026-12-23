import { contextBridge, ipcRenderer } from "electron";
import type {
  Brand,
  CashierDashboardSummary,
  Category,
  DashboardSummary,
  EntityStatusFilter,
  ManagerDashboardSummary,
  CashFlowReport,
  ManagerStockOverviewQuery,
  PaginatedManagerStockOverview,
  GoodsReceiptDetail,
  GoodsReceiptListQuery,
  PaginatedVendorPayments,
  VendorCreditLedger,
  VendorCreditQuery,
  VendorLedger,
  VendorPaymentListQuery,
  InventoryInOutReport,
  InventoryMovementListItem,
  InventoryAdjustmentDetail,
  InventoryOutDetail,
  InventoryOutListQuery,
  InventoryOutReturnDetail,
  InventoryOutReturnListQuery,
  PaginatedInventoryOuts,
  PaginatedInventoryOutReturns,
  PaginatedProducts,
  PaginatedPurchaseOrders,
  PaginatedGoodsReceipts,
  PaginatedSales,
  PaginatedSaleRegister,
  PaginatedSaleReturns,
  PaginatedVendors,
  ProductDetail,
  ProductListQuery,
  ProductSkuDetail,
  ProductSupplierRow,
  PurchaseOrderDetail,
  PurchaseOrderListQuery,
  SaleDetail,
  SaleListQuery,
  SaleRegisterQuery,
  SaleReturnDetail,
  SaleReturnListQuery,
  ReturnableSaleLine,
  OpenTillRequest,
  ReopenTillRequest,
  TillListItem,
  TillSessionDetail,
  TillStatus,
  WithdrawTillRequest,
  ReceivingDraft,
  SkuBarcodeLookupResult,
  SkuDetail,
  SkuSearchResult,
  SkuSupplier,
  StockMovementRow,
  UnitListItem,
  VendorDetail,
  VendorGroup,
  VendorListQuery,
  VendorReturnDetail,
  VendorReturnListQuery,
  PaginatedVendorReturns,
  PendingVendorReturnLine,
  PosCardTerminalPushResult,
  PosCardTerminalSettings,
  PosPrinterInfo,
  PosPrinterSettings,
  PosSerialPortInfo,
  VendorSku,
  WarehouseListItem,
  WarehouseStockRow,
  TaxReportKind,
  TaxReportSummary,
  ReportQuery,
  ReportResult,
} from "@blackbox/shared";

type LocalDbStatus =
  | {
      connected: true;
      path: string;
      migrationsApplied: number;
      latestMigration: string | null;
    }
  | {
      connected: false;
      path: string | null;
      error: string;
    };

type Ok = { ok: true };

contextBridge.exposeInMainWorld("blackbox", {
  platform: process.platform,
  getAppVersion: () =>
    ipcRenderer.invoke("app:getVersion") as Promise<string>,
  printPage: (options: {
    widthMicrons: number;
    heightMicrons: number;
    silent?: boolean;
  }) =>
    ipcRenderer.invoke("print:page", options) as Promise<boolean>,
  api: {
    request: (request: {
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: string;
      timeoutMs: number;
    }) =>
      ipcRenderer.invoke("api:request", request) as Promise<
        | { networkError: string }
        | {
            status: number;
            statusText: string;
            headers: Record<string, string>;
            body: string;
          }
      >,
  },
  localDb: {
    getStatus: () =>
      ipcRenderer.invoke("localDb:getStatus") as Promise<LocalDbStatus>,
    wipe: () => ipcRenderer.invoke("localDb:wipe") as Promise<Ok>,
    reopen: () => ipcRenderer.invoke("localDb:reopen") as Promise<Ok>,
    rebuildPosBalanceFromDocuments: () =>
      ipcRenderer.invoke(
        "localDb:rebuildPosBalanceFromDocuments",
      ) as Promise<Ok>,
    revealDatabaseInFolder: () =>
      ipcRenderer.invoke("localDb:revealDatabaseInFolder") as Promise<
        Ok | { ok: false; message: string }
      >,
    getSyncMeta: (key: string) =>
      ipcRenderer.invoke("localDb:getSyncMeta", key) as Promise<string | null>,
    setSyncMeta: (key: string, value: string) =>
      ipcRenderer.invoke("localDb:setSyncMeta", key, value) as Promise<Ok>,
    markTillSyncBackfillComplete: () =>
      ipcRenderer.invoke(
        "localDb:markTillSyncBackfillComplete",
      ) as Promise<{ ok: true }>,
    resolveCanonicalEntityId: (input: unknown) =>
      ipcRenderer.invoke(
        "localDb:resolveCanonicalEntityId",
        input,
      ) as Promise<string | null>,
    upsertBrands: (rows: Brand[]) =>
      ipcRenderer.invoke("localDb:upsertBrands", rows) as Promise<Ok>,
    upsertCategories: (rows: Category[]) =>
      ipcRenderer.invoke("localDb:upsertCategories", rows) as Promise<Ok>,
    upsertUnits: (rows: UnitListItem[]) =>
      ipcRenderer.invoke("localDb:upsertUnits", rows) as Promise<Ok>,
    upsertVendorGroups: (rows: VendorGroup[]) =>
      ipcRenderer.invoke("localDb:upsertVendorGroups", rows) as Promise<Ok>,
    upsertWarehouses: (rows: WarehouseListItem[]) =>
      ipcRenderer.invoke("localDb:upsertWarehouses", rows) as Promise<Ok>,
    upsertProducts: (rows: ProductDetail[]) =>
      ipcRenderer.invoke("localDb:upsertProducts", rows) as Promise<Ok>,
    upsertProductSkus: (rows: ProductSkuDetail[]) =>
      ipcRenderer.invoke("localDb:upsertProductSkus", rows) as Promise<Ok>,
    upsertVendors: (rows: VendorDetail[]) =>
      ipcRenderer.invoke("localDb:upsertVendors", rows) as Promise<Ok>,
    upsertVendorSkus: (rows: VendorSku[]) =>
      ipcRenderer.invoke("localDb:upsertVendorSkus", rows) as Promise<Ok>,
    upsertPurchaseOrders: (rows: PurchaseOrderDetail[]) =>
      ipcRenderer.invoke("localDb:upsertPurchaseOrders", rows) as Promise<Ok>,
    upsertStockRows: (rows: WarehouseStockRow[]) =>
      ipcRenderer.invoke("localDb:upsertStockRows", rows) as Promise<Ok>,
    upsertVendor: (detail: VendorDetail) =>
      ipcRenderer.invoke("localDb:upsertVendor", detail) as Promise<Ok>,
    upsertVendorSku: (row: VendorSku) =>
      ipcRenderer.invoke("localDb:upsertVendorSku", row) as Promise<Ok>,
    deactivateVendorSku: (id: string) =>
      ipcRenderer.invoke("localDb:deactivateVendorSku", id) as Promise<Ok>,
    upsertProduct: (detail: ProductDetail) =>
      ipcRenderer.invoke("localDb:upsertProduct", detail) as Promise<Ok>,
    upsertProductSku: (row: ProductSkuDetail) =>
      ipcRenderer.invoke("localDb:upsertProductSku", row) as Promise<Ok>,
    upsertPurchaseOrder: (detail: PurchaseOrderDetail) =>
      ipcRenderer.invoke("localDb:upsertPurchaseOrder", detail) as Promise<Ok>,
    upsertGoodsReceipt: (detail: GoodsReceiptDetail) =>
      ipcRenderer.invoke("localDb:upsertGoodsReceipt", detail) as Promise<Ok>,
    upsertGoodsReceipts: (rows: GoodsReceiptDetail[]) =>
      ipcRenderer.invoke("localDb:upsertGoodsReceipts", rows) as Promise<Ok>,
    upsertInventoryOut: (detail: InventoryOutDetail) =>
      ipcRenderer.invoke("localDb:upsertInventoryOut", detail) as Promise<Ok>,
    upsertInventoryOuts: (rows: InventoryOutDetail[]) =>
      ipcRenderer.invoke("localDb:upsertInventoryOuts", rows) as Promise<Ok>,
    upsertInventoryAdjustments: (rows: InventoryAdjustmentDetail[]) =>
      ipcRenderer.invoke(
        "localDb:upsertInventoryAdjustments",
        rows,
      ) as Promise<Ok>,
    upsertInventoryOutReturn: (detail: InventoryOutReturnDetail) =>
      ipcRenderer.invoke(
        "localDb:upsertInventoryOutReturn",
        detail,
      ) as Promise<Ok>,
    upsertInventoryOutReturns: (rows: InventoryOutReturnDetail[]) =>
      ipcRenderer.invoke(
        "localDb:upsertInventoryOutReturns",
        rows,
      ) as Promise<Ok>,
    upsertSale: (detail: SaleDetail) =>
      ipcRenderer.invoke("localDb:upsertSale", detail) as Promise<Ok>,
    upsertSaleDraft: (detail: SaleDetail) =>
      ipcRenderer.invoke("localDb:upsertSaleDraft", detail) as Promise<Ok>,
    deleteSaleDraft: (id: string) =>
      ipcRenderer.invoke("localDb:deleteSaleDraft", id) as Promise<{ ok: boolean }>,
    countDraftSales: () =>
      ipcRenderer.invoke("localDb:countDraftSales") as Promise<number>,
    countHeldBillsForCashier: (
      userId: string,
      excludeSaleId?: string | null,
    ) =>
      ipcRenderer.invoke(
        "localDb:countHeldBillsForCashier",
        userId,
        excludeSaleId,
      ) as Promise<number>,
    openCartHasProducts: (userId: string) =>
      ipcRenderer.invoke("localDb:openCartHasProducts", userId) as Promise<boolean>,
    clearCashierDrafts: (userId: string) =>
      ipcRenderer.invoke("localDb:clearCashierDrafts", userId) as Promise<{
        ok: true;
        cleared: number;
      }>,
    getDraftSaleReservedQty: (
      warehouseId: string,
      productSkuId: string,
      excludeSaleId?: string | null,
    ) =>
      ipcRenderer.invoke(
        "localDb:getDraftSaleReservedQty",
        warehouseId,
        productSkuId,
        excludeSaleId,
      ) as Promise<number>,
    getPosAvailableForSale: (
      warehouseId: string,
      productSkuId: string,
      excludeSaleId?: string | null,
    ) =>
      ipcRenderer.invoke(
        "localDb:getPosAvailableForSale",
        warehouseId,
        productSkuId,
        excludeSaleId,
      ) as Promise<number>,
    upsertSales: (rows: SaleDetail[]) =>
      ipcRenderer.invoke("localDb:upsertSales", rows) as Promise<Ok>,
    upsertVendorReturn: (detail: VendorReturnDetail) =>
      ipcRenderer.invoke("localDb:upsertVendorReturn", detail) as Promise<Ok>,
    upsertVendorReturns: (rows: VendorReturnDetail[]) =>
      ipcRenderer.invoke("localDb:upsertVendorReturns", rows) as Promise<Ok>,
    upsertInventoryMovements: (rows: InventoryMovementListItem[]) =>
      ipcRenderer.invoke(
        "localDb:upsertInventoryMovements",
        rows,
      ) as Promise<Ok>,
    listProducts: (query?: ProductListQuery) =>
      ipcRenderer.invoke("localDb:listProducts", query) as Promise<PaginatedProducts>,
    listVendors: (query?: VendorListQuery) =>
      ipcRenderer.invoke("localDb:listVendors", query) as Promise<PaginatedVendors>,
    listPurchaseOrders: (query?: PurchaseOrderListQuery) =>
      ipcRenderer.invoke(
        "localDb:listPurchaseOrders",
        query,
      ) as Promise<PaginatedPurchaseOrders>,
    listGoodsReceipts: (query?: GoodsReceiptListQuery) =>
      ipcRenderer.invoke(
        "localDb:listGoodsReceipts",
        query,
      ) as Promise<PaginatedGoodsReceipts>,
    upsertVendorLedgerEntriesFromPull: (
      entries: import("@blackbox/shared").VendorLedgerEntry[],
    ) =>
      ipcRenderer.invoke(
        "localDb:upsertVendorLedgerEntriesFromPull",
        entries,
      ) as Promise<{ ok: true }>,
    getVendorLedger: (vendorId: string) =>
      ipcRenderer.invoke(
        "localDb:getVendorLedger",
        vendorId,
      ) as Promise<VendorLedger>,
    listVendorPayments: (query?: VendorPaymentListQuery) =>
      ipcRenderer.invoke(
        "localDb:listVendorPayments",
        query,
      ) as Promise<PaginatedVendorPayments>,
    listVendorCredits: (query?: VendorCreditQuery) =>
      ipcRenderer.invoke(
        "localDb:listVendorCredits",
        query,
      ) as Promise<VendorCreditLedger>,
    listPoNumbers: () =>
      ipcRenderer.invoke("localDb:listPoNumbers") as Promise<string[]>,
    listSkuCodes: () =>
      ipcRenderer.invoke("localDb:listSkuCodes") as Promise<string[]>,
    listReceiptNumbers: () =>
      ipcRenderer.invoke("localDb:listReceiptNumbers") as Promise<string[]>,
    listOutNumbers: () =>
      ipcRenderer.invoke("localDb:listOutNumbers") as Promise<string[]>,
    listOutReturnNumbers: () =>
      ipcRenderer.invoke("localDb:listOutReturnNumbers") as Promise<string[]>,
    listSaleNumbers: () =>
      ipcRenderer.invoke("localDb:listSaleNumbers") as Promise<string[]>,
    listHoldNumbers: () =>
      ipcRenderer.invoke("localDb:listHoldNumbers") as Promise<string[]>,
    allocateDocumentNumber: (input: {
      documentType: import("@blackbox/shared").DocumentCounterType;
      tenantName: string;
      deviceCode: string;
    }) =>
      ipcRenderer.invoke("localDb:allocateDocumentNumber", input) as Promise<string>,
    peekDocumentNumber: (input: {
      documentType: import("@blackbox/shared").DocumentCounterType;
      tenantName: string;
      deviceCode: string;
    }) =>
      ipcRenderer.invoke("localDb:peekDocumentNumber", input) as Promise<string>,
    listInventoryOuts: (query?: InventoryOutListQuery) =>
      ipcRenderer.invoke(
        "localDb:listInventoryOuts",
        query,
      ) as Promise<PaginatedInventoryOuts>,
    listInventoryOutReturns: (query?: InventoryOutReturnListQuery) =>
      ipcRenderer.invoke(
        "localDb:listInventoryOutReturns",
        query,
      ) as Promise<PaginatedInventoryOutReturns>,
    listSales: (query?: SaleListQuery) =>
      ipcRenderer.invoke("localDb:listSales", query) as Promise<PaginatedSales>,
    listSaleRegister: (query?: SaleRegisterQuery) =>
      ipcRenderer.invoke(
        "localDb:listSaleRegister",
        query,
      ) as Promise<PaginatedSaleRegister>,
    getCurrentTill: (userId: string) =>
      ipcRenderer.invoke("localDb:getCurrentTill", userId) as Promise<TillSessionDetail | null>,
    getLatestTillSession: (userId: string) =>
      ipcRenderer.invoke(
        "localDb:getLatestTillSession",
        userId,
      ) as Promise<TillSessionDetail | null>,
    listTills: (query?: { status?: TillStatus; userId?: string }) =>
      ipcRenderer.invoke("localDb:listTills", query) as Promise<TillListItem[]>,
    openTill: (input: {
      userId: string;
      userName: string;
      tillUsername: string;
      body: OpenTillRequest;
      requireApproval: boolean;
      funderUserId?: string;
      funderName?: string;
    }) => ipcRenderer.invoke("localDb:openTill", input) as Promise<TillSessionDetail>,
    approveTill: (input: {
      id: string;
      managerId: string;
      managerName: string;
    }) => ipcRenderer.invoke("localDb:approveTill", input) as Promise<TillSessionDetail>,
    withdrawTill: (input: {
      id: string;
      managerId: string;
      managerName: string;
      body: WithdrawTillRequest;
    }) => ipcRenderer.invoke("localDb:withdrawTill", input) as Promise<TillSessionDetail>,
    collectCashTill: (input: {
      id: string;
      managerId: string;
      managerName: string;
      body: WithdrawTillRequest;
    }) => ipcRenderer.invoke("localDb:collectCashTill", input) as Promise<TillSessionDetail>,
    injectCashTill: (input: {
      id: string;
      managerId: string;
      managerName: string;
      fundedByUserId: string;
      fundedByName: string;
      amount: number;
    }) => ipcRenderer.invoke("localDb:injectCashTill", input) as Promise<TillSessionDetail>,
    collectCashByAmount: (input: {
      userId: string;
      userName: string;
      amount: number;
      supervisorUserId?: string;
      collectedByName?: string;
      reason?: string | null;
    }) =>
      ipcRenderer.invoke("localDb:collectCashByAmount", input) as Promise<TillSessionDetail>,
    closeTill: (input: {
      userId: string;
      userName: string;
    }) =>
      ipcRenderer.invoke("localDb:closeTill", input) as Promise<TillSessionDetail>,
    reopenTill: (input: {
      id: string;
      managerId: string;
      managerName: string;
      body: ReopenTillRequest;
    }) => ipcRenderer.invoke("localDb:reopenTill", input) as Promise<TillSessionDetail>,
    upsertTillSession: (detail: TillSessionDetail) =>
      ipcRenderer.invoke("localDb:upsertTillSession", detail) as Promise<{ ok: true }>,
    assertTillCanPostSale: (input: {
      userId: string;
      skipForManager?: boolean;
      cashPaymentTotal: number;
    }) =>
      ipcRenderer.invoke("localDb:assertTillCanPostSale", input) as Promise<{ ok: true }>,
    applyTillCashFromSale: (input: {
      userId: string;
      skipForManager?: boolean;
      cashPaymentTotal: number;
    }) =>
      ipcRenderer.invoke("localDb:applyTillCashFromSale", input) as Promise<{ ok: true }>,
    applyTillCashRefund: (input: {
      userId: string;
      skipForManager?: boolean;
      refundAmount: number;
    }) =>
      ipcRenderer.invoke("localDb:applyTillCashRefund", input) as Promise<{ ok: true }>,
    applyTillReturnCreditOnSale: (input: {
      userId: string;
      skipForManager?: boolean;
      cashPaymentTotal: number;
      cashBackFromCredit: number;
    }) =>
      ipcRenderer.invoke(
        "localDb:applyTillReturnCreditOnSale",
        input,
      ) as Promise<{ ok: true }>,
    assertTillCanPayRefund: (input: {
      userId: string;
      skipForManager?: boolean;
      refundAmount: number;
    }) =>
      ipcRenderer.invoke("localDb:assertTillCanPayRefund", input) as Promise<{ ok: true }>,
    appendPendingActivityLog: (input: {
      id: string;
      payload: import("@blackbox/shared").CreateActivityLogRequest;
    }) =>
      ipcRenderer.invoke("localDb:appendPendingActivityLog", input) as Promise<{
        ok: true;
      }>,
    appendLocalActivityLog: (item: import("@blackbox/shared").ActivityLogItem) =>
      ipcRenderer.invoke("localDb:appendLocalActivityLog", item) as Promise<{
        ok: true;
      }>,
    upsertActivityLogsFromPull: (
      items: import("@blackbox/shared").ActivityLogItem[],
    ) =>
      ipcRenderer.invoke("localDb:upsertActivityLogsFromPull", items) as Promise<{
        ok: true;
      }>,
    listLocalActivityLogs: (
      query?: import("@blackbox/shared").ActivityLogListQuery,
    ) =>
      ipcRenderer.invoke("localDb:listLocalActivityLogs", query ?? {}) as Promise<
        import("@blackbox/shared").PaginatedActivityLogs
      >,
    markActivityLogSynced: (id: string) =>
      ipcRenderer.invoke("localDb:markActivityLogSynced", id) as Promise<{
        ok: true;
      }>,
    listPendingActivityLogs: () =>
      ipcRenderer.invoke("localDb:listPendingActivityLogs") as Promise<
        Array<{
          id: string;
          payload: import("@blackbox/shared").CreateActivityLogRequest;
          createdAt: string;
        }>
      >,
    deletePendingActivityLog: (id: string) =>
      ipcRenderer.invoke("localDb:deletePendingActivityLog", id) as Promise<{
        ok: true;
      }>,
    inventoryOutReturnableQuantity: (warehouseId: string, productSkuId: string) =>
      ipcRenderer.invoke(
        "localDb:inventoryOutReturnableQuantity",
        warehouseId,
        productSkuId,
      ) as Promise<{ quantityAvailable: number }>,
    applyInventoryOutBalanceDelta: (
      warehouseId: string,
      productSkuId: string,
      deltaQty: number,
      unitCost: number,
    ) =>
      ipcRenderer.invoke(
        "localDb:applyInventoryOutBalanceDelta",
        warehouseId,
        productSkuId,
        deltaQty,
        unitCost,
      ) as Promise<Ok>,
    getDashboardSummary: () =>
      ipcRenderer.invoke(
        "localDb:getDashboardSummary",
      ) as Promise<DashboardSummary>,
    getCashierDashboardSummary: (userId: string) =>
      ipcRenderer.invoke(
        "localDb:getCashierDashboardSummary",
        userId,
      ) as Promise<CashierDashboardSummary>,
    getOwnerCashBalance: (ownerUserId: string) =>
      ipcRenderer.invoke(
        "localDb:getOwnerCashBalance",
        ownerUserId,
      ) as Promise<number>,
    getManagerDashboardSummary: (
      userId: string,
      seeAll?: boolean,
      managerName?: string,
    ) =>
      ipcRenderer.invoke(
        "localDb:getManagerDashboardSummary",
        userId,
        seeAll ?? false,
        managerName ?? "",
      ) as Promise<ManagerDashboardSummary>,
    getCashFlow: (query: {
      userId: string;
      managerName: string;
      seeAll: boolean;
      from: string;
      to: string;
    }) =>
      ipcRenderer.invoke("localDb:getCashFlow", query) as Promise<CashFlowReport>,
    listManagerStockOverview: (query?: ManagerStockOverviewQuery) =>
      ipcRenderer.invoke(
        "localDb:listManagerStockOverview",
        query ?? {},
      ) as Promise<PaginatedManagerStockOverview>,
    listBrands: (status?: EntityStatusFilter) =>
      ipcRenderer.invoke("localDb:listBrands", status) as Promise<Brand[]>,
    getBrand: (id: string) =>
      ipcRenderer.invoke("localDb:getBrand", id) as Promise<Brand | null>,
    listCategories: (status?: EntityStatusFilter) =>
      ipcRenderer.invoke("localDb:listCategories", status) as Promise<Category[]>,
    getCategory: (id: string) =>
      ipcRenderer.invoke("localDb:getCategory", id) as Promise<Category | null>,
    listVendorGroups: (status?: EntityStatusFilter) =>
      ipcRenderer.invoke(
        "localDb:listVendorGroups",
        status,
      ) as Promise<VendorGroup[]>,
    getVendorGroup: (id: string) =>
      ipcRenderer.invoke("localDb:getVendorGroup", id) as Promise<
        VendorGroup | null
      >,
    listWarehouses: (status?: EntityStatusFilter) =>
      ipcRenderer.invoke(
        "localDb:listWarehouses",
        status,
      ) as Promise<WarehouseListItem[]>,
    getWarehouse: (id: string) =>
      ipcRenderer.invoke("localDb:getWarehouse", id) as Promise<
        WarehouseListItem | null
      >,
    listUnits: () =>
      ipcRenderer.invoke("localDb:listUnits") as Promise<UnitListItem[]>,
    getProduct: (id: string) =>
      ipcRenderer.invoke("localDb:getProduct", id) as Promise<ProductDetail | null>,
    getProductProfile: (id: string) =>
      ipcRenderer.invoke("localDb:getProductProfile", id) as Promise<{
        product: ProductDetail;
        skus: ProductSkuDetail[];
        suppliers: ProductSupplierRow[];
        inventory: WarehouseStockRow[];
        movements: StockMovementRow[];
      } | null>,
    getVendor: (id: string) =>
      ipcRenderer.invoke("localDb:getVendor", id) as Promise<VendorDetail | null>,
    getVendorProfile: (id: string) =>
      ipcRenderer.invoke("localDb:getVendorProfile", id) as Promise<{
        vendor: VendorDetail;
        skus: VendorSku[];
      } | null>,
    listVendorSkus: (vendorId: string, q?: string, warehouseId?: string) =>
      ipcRenderer.invoke(
        "localDb:listVendorSkus",
        vendorId,
        q,
        warehouseId,
      ) as Promise<VendorSku[]>,
    getSku: (id: string) =>
      ipcRenderer.invoke("localDb:getSku", id) as Promise<SkuDetail | null>,
    getVendorSku: (id: string) =>
      ipcRenderer.invoke("localDb:getVendorSku", id) as Promise<VendorSku | null>,
    applyPurchaseAvgCost: (
      productSkuId: string,
      inventoryDelta: number,
      receivingUnitCost: number,
      unitsPerPurchaseUnit: number,
    ) =>
      ipcRenderer.invoke(
        "localDb:applyPurchaseAvgCost",
        productSkuId,
        inventoryDelta,
        receivingUnitCost,
        unitsPerPurchaseUnit,
      ) as Promise<{ sku: SkuDetail; avgCost: number } | null>,
    getSkuProfile: (id: string) =>
      ipcRenderer.invoke("localDb:getSkuProfile", id) as Promise<{
        sku: SkuDetail;
        suppliers: SkuSupplier[];
        inventory: WarehouseStockRow[];
      } | null>,
    searchSkus: (q?: string, warehouseId?: string) =>
      ipcRenderer.invoke(
        "localDb:searchSkus",
        q,
        warehouseId,
      ) as Promise<SkuSearchResult[]>,
    getSkuByBarcode: (
      barcode: string,
      warehouseId: string,
      balanceSource?: "stock" | "pos",
      excludeDraftSaleId?: string | null,
    ) =>
      ipcRenderer.invoke(
        "localDb:getSkuByBarcode",
        barcode,
        warehouseId,
        balanceSource,
        excludeDraftSaleId,
      ) as Promise<SkuSearchResult | null>,
    lookupSkuByBarcode: (barcode: string) =>
      ipcRenderer.invoke(
        "localDb:lookupSkuByBarcode",
        barcode,
      ) as Promise<SkuBarcodeLookupResult | null>,
    lookupSkuByCode: (sku: string) =>
      ipcRenderer.invoke(
        "localDb:lookupSkuByCode",
        sku,
      ) as Promise<SkuBarcodeLookupResult | null>,
    listSkuBarcodes: (skuId: string) =>
      ipcRenderer.invoke(
        "localDb:listSkuBarcodes",
        skuId,
      ) as Promise<import("@blackbox/shared").SkuBarcode[]>,
    upsertSkuBarcode: (row: import("@blackbox/shared").SkuBarcode) =>
      ipcRenderer.invoke("localDb:upsertSkuBarcode", row),
    deleteSkuBarcode: (id: string, productSkuId: string) =>
      ipcRenderer.invoke("localDb:deleteSkuBarcode", id, productSkuId),
    getPurchaseOrder: (id: string) =>
      ipcRenderer.invoke(
        "localDb:getPurchaseOrder",
        id,
      ) as Promise<PurchaseOrderDetail | null>,
    getReceivingDraft: (poId: string) =>
      ipcRenderer.invoke(
        "localDb:getReceivingDraft",
        poId,
      ) as Promise<ReceivingDraft | null>,
    getGoodsReceipt: (id: string) =>
      ipcRenderer.invoke(
        "localDb:getGoodsReceipt",
        id,
      ) as Promise<GoodsReceiptDetail | null>,
    getInventoryOut: (id: string) =>
      ipcRenderer.invoke(
        "localDb:getInventoryOut",
        id,
      ) as Promise<InventoryOutDetail | null>,
    getInventoryOutReturn: (id: string) =>
      ipcRenderer.invoke(
        "localDb:getInventoryOutReturn",
        id,
      ) as Promise<InventoryOutReturnDetail | null>,
    getSale: (id: string) =>
      ipcRenderer.invoke("localDb:getSale", id) as Promise<SaleDetail | null>,
    listPendingFbrSales: () =>
      ipcRenderer.invoke(
        "localDb:listPendingFbrSales",
      ) as Promise<SaleDetail[]>,
    listSaleReturns: (query?: SaleReturnListQuery) =>
      ipcRenderer.invoke(
        "localDb:listSaleReturns",
        query,
      ) as Promise<PaginatedSaleReturns>,
    getSaleReturn: (id: string) =>
      ipcRenderer.invoke(
        "localDb:getSaleReturn",
        id,
      ) as Promise<SaleReturnDetail | null>,
    getReturnableSaleLines: (saleId: string) =>
      ipcRenderer.invoke(
        "localDb:getReturnableSaleLines",
        saleId,
      ) as Promise<ReturnableSaleLine[]>,
    upsertSaleReturn: (detail: SaleReturnDetail) =>
      ipcRenderer.invoke(
        "localDb:upsertSaleReturn",
        detail,
      ) as Promise<{ ok: true }>,
    lookupSaleReturn: (returnNumber: string) =>
      ipcRenderer.invoke(
        "localDb:lookupSaleReturn",
        returnNumber,
      ) as Promise<import("@blackbox/shared").SaleReturnLookupSummary>,
    resolveSaleByNumber: (saleNumber: string) =>
      ipcRenderer.invoke(
        "localDb:resolveSaleByNumber",
        saleNumber,
      ) as Promise<{ id: string; saleNumber: string } | null>,
    resolveSaleReturnByNumber: (returnNumber: string) =>
      ipcRenderer.invoke(
        "localDb:resolveSaleReturnByNumber",
        returnNumber,
      ) as Promise<{ id: string; returnNumber: string } | null>,
    getSaleReturnCreditForSale: (saleId: string) =>
      ipcRenderer.invoke(
        "localDb:getSaleReturnCreditForSale",
        saleId,
      ) as Promise<{ returnNumber: string; amount: number } | null>,
    completeSaleReturnStandalone: (input: {
      returnId: string;
      userId: string;
      userName: string;
      refundAmount?: number;
    }) =>
      ipcRenderer.invoke(
        "localDb:completeSaleReturnStandalone",
        input,
      ) as Promise<SaleReturnDetail>,
    completeSaleReturnWithSale: (input: {
      returnId: string;
      saleId: string;
      userId: string;
      userName: string;
    }) =>
      ipcRenderer.invoke(
        "localDb:completeSaleReturnWithSale",
        input,
      ) as Promise<SaleReturnDetail>,
    listSaleReturnNumbers: () =>
      ipcRenderer.invoke(
        "localDb:listSaleReturnNumbers",
      ) as Promise<string[]>,
    listVendorReturns: (query?: VendorReturnListQuery) =>
      ipcRenderer.invoke(
        "localDb:listVendorReturns",
        query,
      ) as Promise<PaginatedVendorReturns>,
    getVendorReturn: (id: string) =>
      ipcRenderer.invoke(
        "localDb:getVendorReturn",
        id,
      ) as Promise<VendorReturnDetail | null>,
    listPendingVendorReturns: (vendorId: string) =>
      ipcRenderer.invoke(
        "localDb:listPendingVendorReturns",
        vendorId,
      ) as Promise<PendingVendorReturnLine[]>,
    lastPurchaseCost: (vendorId: string, productSkuId: string) =>
      ipcRenderer.invoke(
        "localDb:lastPurchaseCost",
        vendorId,
        productSkuId,
      ) as Promise<number>,
    vendorReturnableQuantity: (
      vendorId: string,
      productSkuId: string,
      warehouseId: string,
    ) =>
      ipcRenderer.invoke(
        "localDb:vendorReturnableQuantity",
        vendorId,
        productSkuId,
        warehouseId,
      ) as Promise<number>,
    inventoryInOutReport: (dateFrom: string, dateTo: string) =>
      ipcRenderer.invoke(
        "localDb:inventoryInOutReport",
        dateFrom,
        dateTo,
      ) as Promise<InventoryInOutReport>,
    taxReportSummary: (
      dateFrom: string,
      dateTo: string,
      vendorId?: string | null,
      taxKind?: TaxReportKind,
    ) =>
      ipcRenderer.invoke(
        "localDb:taxReportSummary",
        dateFrom,
        dateTo,
        vendorId,
        taxKind,
      ) as Promise<TaxReportSummary>,
    report: (query: ReportQuery) =>
      ipcRenderer.invoke("localDb:report", query) as Promise<ReportResult>,
    reportFilters: () =>
      ipcRenderer.invoke("localDb:reportFilters") as Promise<{
        products: { id: string; name: string }[];
        cashiers: { id: string; name: string }[];
      }>,
  },
  identity: {
    getComputerName: () =>
      ipcRenderer.invoke("identity:getComputerName") as Promise<string>,
    getFingerprint: () =>
      ipcRenderer.invoke("identity:getFingerprint") as Promise<string>,
    getStableFingerprint: () =>
      ipcRenderer.invoke("identity:getStableFingerprint") as Promise<
        string | null
      >,
    persistFingerprint: (fingerprint: string) =>
      ipcRenderer.invoke("identity:persistFingerprint", fingerprint) as Promise<{
        ok: true;
      }>,
    get: () =>
      ipcRenderer.invoke("identity:get") as Promise<{
        tenantId: string;
        deviceId: string;
        instanceId: string;
      } | null>,
    bind: (identity: {
      tenantId: string;
      deviceId: string;
      instanceId: string;
    }) => ipcRenderer.invoke("identity:bind", identity) as Promise<{ ok: true }>,
  },
  pos: {
    getPrinterSettings: () =>
      ipcRenderer.invoke("pos:getPrinterSettings") as Promise<PosPrinterSettings>,
    savePrinterSettings: (settings: PosPrinterSettings) =>
      ipcRenderer.invoke("pos:savePrinterSettings", settings) as Promise<{
        ok: true;
      }>,
    listPrinters: () =>
      ipcRenderer.invoke("pos:listPrinters") as Promise<PosPrinterInfo[]>,
    openCashDrawer: () =>
      ipcRenderer.invoke("pos:openCashDrawer") as Promise<{ ok: true }>,
    testDrawer: () =>
      ipcRenderer.invoke("pos:testDrawer") as Promise<{ ok: true }>,
    getCardTerminalSettings: () =>
      ipcRenderer.invoke(
        "pos:getCardTerminalSettings",
      ) as Promise<PosCardTerminalSettings>,
    saveCardTerminalSettings: (settings: PosCardTerminalSettings) =>
      ipcRenderer.invoke("pos:saveCardTerminalSettings", settings) as Promise<{
        ok: true;
      }>,
    listSerialPorts: () =>
      ipcRenderer.invoke("pos:listSerialPorts") as Promise<PosSerialPortInfo[]>,
    pushCardAmount: (amount: number) =>
      ipcRenderer.invoke(
        "pos:pushCardAmount",
        amount,
      ) as Promise<PosCardTerminalPushResult>,
    testCardTerminal: (settings?: PosCardTerminalSettings) =>
      ipcRenderer.invoke(
        "pos:testCardTerminal",
        settings,
      ) as Promise<PosCardTerminalPushResult>,
  },
  sync: {
    listOutbox: (limit?: number) => ipcRenderer.invoke("sync:listOutbox", limit),
    listOutboxForEntity: (entityType: string, entityId: string) =>
      ipcRenderer.invoke("sync:listOutboxForEntity", entityType, entityId),
    markPushing: (ids: string[]) =>
      ipcRenderer.invoke("sync:markPushing", ids) as Promise<{ ok: true }>,
    markAcked: (changeId: string, seq?: string) =>
      ipcRenderer.invoke("sync:markAcked", changeId, seq) as Promise<{
        ok: true;
      }>,
    markPending: (changeId: string, error: string) =>
      ipcRenderer.invoke("sync:markPending", changeId, error) as Promise<{
        ok: true;
      }>,
    markRejected: (changeId: string, error: string) =>
      ipcRenderer.invoke("sync:markRejected", changeId, error) as Promise<{
        ok: true;
      }>,
    pullCursor: (stream: string) =>
      ipcRenderer.invoke("sync:pullCursor", stream) as Promise<string>,
    applyPull: (payload: {
      changes: import("@blackbox/shared").SyncChangeDto[];
      nextCursor: string;
      stream: string;
      bootstrapOnly?: boolean;
    }) => ipcRenderer.invoke("sync:applyPull", payload) as Promise<{ ok: true }>,
    applyCashLedgerBootstrap: (
      items: import("@blackbox/shared").SyncCashLedgerBootstrapItem[],
    ) =>
      ipcRenderer.invoke("sync:applyCashLedgerBootstrap", items) as Promise<{
        ok: true;
      }>,
    pendingCount: () =>
      ipcRenderer.invoke("sync:pendingCount") as Promise<number>,
    enqueue: (input: unknown) =>
      ipcRenderer.invoke("sync:enqueue", input) as Promise<{ changeId: string }>,
    commit: (input: unknown) =>
      ipcRenderer.invoke("sync:commit", input) as Promise<{ changeId: string }>,
    seedEntityVersions: (
      items: Array<{
        entityType: string;
        entityId: string;
        entityVersion: number;
      }>,
    ) =>
      ipcRenderer.invoke("sync:seedEntityVersions", items) as Promise<{
        ok: true;
      }>,
  },
  totp: {
    verifySupervisorCode: (
      code: string,
      options?: { managerOnly?: boolean; ownerOnly?: boolean },
    ) =>
      ipcRenderer.invoke("totp:verifySupervisorCode", code, options) as Promise<
        import("@blackbox/shared").TotpVerifySupervisorCodeResult
      >,
    replaceSupervisorCache: (
      entries: Array<{
        userId: string;
        secretBase32: string;
        displayName: string;
        roleKey: string;
        ownerApprover: boolean;
      }>,
    ) =>
      ipcRenderer.invoke("localDb:replaceSupervisorTotp", entries) as Promise<{
        ok: true;
      }>,
    listSupervisorUsers: () =>
      ipcRenderer.invoke("localDb:listSupervisorTotpUsers") as Promise<
        string[]
      >,
    hasSupervisorCache: () =>
      ipcRenderer.invoke("localDb:hasSupervisorTotp") as Promise<boolean>,
  },
});
