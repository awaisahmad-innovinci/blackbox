import { app, BrowserWindow, ipcMain, shell } from "electron";
import dns from "node:dns";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type {
  Brand,
  Category,
  EntityStatusFilter,
  GoodsReceiptDetail,
  GoodsReceiptListQuery,
  InventoryMovementListItem,
  InventoryAdjustmentDetail,
  InventoryOutDetail,
  InventoryOutListQuery,
  InventoryOutReturnDetail,
  InventoryOutReturnListQuery,
  ManagerStockOverviewQuery,
  ProductDetail,
  ProductListQuery,
  ProductSkuDetail,
  PurchaseOrderDetail,
  PurchaseOrderListQuery,
  SaleDetail,
  SaleListQuery,
  SaleRegisterQuery,
  SaleReturnDetail,
  SaleReturnListQuery,
  OpenTillRequest,
  ReopenTillRequest,
  TillListItem,
  TillSessionDetail,
  TillStatus,
  WithdrawTillRequest,
  UnitListItem,
  VendorDetail,
  VendorGroup,
  VendorListQuery,
  VendorCreditQuery,
  VendorPaymentListQuery,
  VendorReturnDetail,
  VendorReturnListQuery,
  VendorSku,
  WarehouseListItem,
  WarehouseStockRow,
  DocumentCounterType,
} from "@blackbox/shared";
import {
  closeLocalDb,
  getLocalDb,
  getLocalDbStatus,
  isLocalDbUnavailable,
  initLocalDb,
  recordLocalDbInitError,
  reopenLocalDb,
  wipeLocalDb,
} from "./db";
import { registerApiBridgeIpc, logRendererApiNetErrors } from "./api-bridge";
import { startSilentUpdates } from "./silent-update";
import {
  completeSaleReturnStandaloneLocal,
  completeSaleReturnWithSaleLocal,
  listSaleReturnNumbersLocal,
  getSaleReturnCreditForSaleLocal,
  lookupSaleReturnLocal,
  resolveSaleReturnByNumberLocal,
  upsertSaleReturnLocal,
} from "./db/sale-returns-local";
import {
  upsertGoodsReceiptLocal,
  upsertGoodsReceiptsLocal,
} from "./db/goods-receipts-local";
import {
  getVendorLedgerLocal,
  listVendorCreditsLocal,
  listVendorPaymentsLocal,
  upsertVendorLedgerEntriesFromPull,
} from "./db/vendor-ledger-local";
import {
  upsertInventoryOutLocal,
  upsertInventoryOutsLocal,
} from "./db/inventory-out-local";
import { upsertInventoryAdjustmentsLocal } from "./db/inventory-adjustments-local";
import {
  applyInventoryOutBalanceDeltaLocal,
  rebuildInventoryOutBalanceFromDocumentsLocal,
} from "./db/inventory-out-balance-local";
import {
  upsertInventoryOutReturnLocal,
  upsertInventoryOutReturnsLocal,
} from "./db/inventory-out-returns-local";
import {
  clearCashierDraftsLocal,
  countDraftSalesLocal,
  countHeldBillsForCashierLocal,
  deleteSaleDraftLocal,
  openCartHasProductsLocal,
  getDraftSaleReservedQtyLocal,
  getPosAvailableForSaleLocal,
  upsertSaleDraftLocal,
  upsertSaleLocal,
  upsertSalesLocal,
} from "./db/sales-local";
import {
  appendPendingActivityLog,
  appendLocalActivityLog,
  deletePendingActivityLog,
  listLocalActivityLogs,
  listPendingActivityLogs,
  markActivityLogSynced,
  upsertActivityLogsFromPull,
} from "./db/activity-log-local";
import {
  applyTillCashFromSaleLocal,
  applyTillCashRefundLocal,
  applyTillReturnCreditOnSaleLocal,
  assertTillCanPayRefundLocal,
  approveTillLocal,
  assertTillCanPostSaleLocal,
  collectCashByAmountLocal,
  collectCashLocal,
  injectCashLocal,
  closeTillLocal,
  getCurrentTillLocal,
  getLatestTillSessionLocal,
  listTillsLocal,
  enqueueExistingTillsOnce,
  markTillSyncBackfillComplete,
  openTillLocal,
  reopenTillLocal,
  upsertTillSessionLocal,
  withdrawTillLocal,
} from "./db/till-local";
import {
  upsertVendorReturnLocal,
  upsertVendorReturnsLocal,
} from "./db/vendor-returns-local";
import { upsertInventoryMovementsLocal } from "./db/movements-local";
import {
  upsertProductLocal,
  upsertProductSkuLocal,
  upsertProductSkusLocal,
  upsertProductsLocal,
} from "./db/products-local";
import {
  upsertPurchaseOrderLocal,
  upsertPurchaseOrdersLocal,
} from "./db/purchase-orders-local";
import {
  applyPurchaseAvgCostLocal,
  upsertStockRowsLocal,
} from "./db/stock-local";
import { upsertWarehousesLocal } from "./db/warehouses-local";
import { getSyncMeta, setSyncMeta } from "./db/sync-meta";
import {
  hasSupervisorTotpLocal,
  listSupervisorTotpUsersLocal,
  replaceSupervisorTotpLocal,
} from "./db/supervisor-totp-local";
import { verifySupervisorTotpCode } from "./totp-verify";
import {
  upsertBrandsLocal,
  upsertCategoriesLocal,
  upsertUnitsLocal,
  upsertVendorGroupsLocal,
} from "./db/taxonomy-local";
import {
  deactivateVendorSkuLocal,
  upsertVendorLocal,
  upsertVendorSkuLocal,
  upsertVendorSkusLocal,
  upsertVendorsLocal,
} from "./db/vendors-local";
import {
  getGoodsReceiptLocal,
  getInventoryOutLocal,
  getInventoryOutReturnLocal,
  getSaleLocal,
  listPendingFbrSalesLocal,
  getReturnableSaleLinesLocal,
  getSaleReturnLocal,
  resolveSaleByNumberLocal,
  getVendorReturnLocal,
  getProductLocal,
  getProductProfileLocal,
  getPurchaseOrderLocal,
  getReceivingDraftLocal,
  getSkuLocal,
  getSkuProfileLocal,
  getSkuByBarcodeLocal,
  lookupSkuByBarcodeLocal,
  lookupSkuByCodeLocal,
  listSkuCodesLocal,
  getVendorSkuLocal,
  searchSkusLocal,
  listInventoryInOutReportLocal,
  getVendorLocal,
  getVendorProfileLocal,
  listVendorSkusLocal,
} from "./db/entity-get-local";
import {
  deleteSkuBarcodeLocal,
  listSkuBarcodesLocal,
  upsertSkuBarcodeLocal,
} from "./db/sku-barcodes-local";
import { getCashFlowLocal, getOwnerCashBalanceLocal } from "./db/cash-flow-local";
import { getTaxReportSummaryLocal } from "./db/tax-report-local";
import { listSalesReportFiltersLocal, runReportLocal } from "./db/reports-local";
import {
  getCashierDashboardSummaryLocal,
  getDashboardSummaryLocal,
  getManagerDashboardSummaryLocal,
  listManagerStockOverviewLocal,
  listBrandsLocal,
  getBrandLocal,
  listCategoriesLocal,
  getCategoryLocal,
  listProductsLocal,
  listPurchaseOrdersLocal,
  listGoodsReceiptsLocal,
  listPoNumbersLocal,
  listReceiptNumbersLocal,
  listOutNumbersLocal,
  listOutReturnNumbersLocal,
  listHoldNumbersLocal,
  listSaleNumbersLocal,
  listInventoryOutsLocal,
  listInventoryOutReturnsLocal,
  listSalesLocal,
  listSaleRegisterLocal,
  listSaleReturnsLocal,
  listVendorGroupsLocal,
  getVendorGroupLocal,
  listUnitsLocal,
  listVendorsLocal,
  getWarehouseLocal,
  listWarehousesLocal,
  listVendorReturnsLocal,
  listPendingVendorReturnsLocal,
  lastPurchaseCostLocal,
  vendorReturnableQuantityLocal,
  inventoryOutReturnableQuantityLocal,
} from "./db/queries-local";
import {
  allocateDocumentNumberLocal,
  peekDocumentNumberLocal,
} from "./db/document-counters-local";
import {
  getComputerName,
  getOrCreateFingerprint,
  getStableMachineFingerprint,
  persistFingerprint,
  readIdentity,
  writeIdentity,
  type DeviceIdentity,
} from "./db/identity";
import {
  enqueueOutbox,
  listPendingOutbox,
  listPendingOutboxForEntity,
  markOutboxAcked,
  markOutboxPending,
  markOutboxPushing,
  markOutboxRejected,
  pendingOutboxCount,
  requeueRejectedCashOnce,
  requeueRejectedSalesAndTillsOnce,
  requeueRejectedVendorExpensesOnce,
  requeueRejectedVendorLedgerOnce,
  getPullCursor,
  resetStalePushing,
} from "./db/outbox-local";
import {
  applyBootstrapBatch,
  applyPullBatch,
  commitLocalMutation,
} from "./db/sync-apply";
import {
  resolveCanonicalEntityId,
  type CanonicalEntityLookup,
} from "./db/canonical-id-local";
import { seedLocalEntityVersions } from "./db/entity-versions-local";
import { registerPosHandlers } from "./pos/register-pos-handlers";
import { loadPosPrinterSettings } from "./pos/pos-service";

let appMainWindow: BrowserWindow | null = null;

function createWindow(): void {
  const preloadPath = join(__dirname, "../preload/index.js");
  console.log(
    `[preload] path=${preloadPath} exists=${String(existsSync(preloadPath))}`,
  );

  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 1024,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.on("preload-error", (_event, path, error) => {
    console.error("[preload] failed", path, error);
  });

  mainWindow.on("ready-to-show", () => {
    mainWindow.maximize();
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler((details) => {
    void shell.openExternal(details.url);
    return { action: "deny" };
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }

  appMainWindow = mainWindow;
}

function registerIpc(): void {
  ipcMain.handle("localDb:getStatus", () => getLocalDbStatus());
  ipcMain.handle("localDb:wipe", () => {
    wipeLocalDb();
    return { ok: true as const };
  });
  ipcMain.handle("localDb:markTillSyncBackfillComplete", () => {
    markTillSyncBackfillComplete();
    return { ok: true as const };
  });
  ipcMain.handle("localDb:reopen", () => {
    reopenLocalDb();
    return { ok: true as const };
  });
  ipcMain.handle("localDb:rebuildPosBalanceFromDocuments", () => {
    rebuildInventoryOutBalanceFromDocumentsLocal();
    return { ok: true as const };
  });
  ipcMain.handle("localDb:revealDatabaseInFolder", () => {
    const status = getLocalDbStatus();
    if (!status.connected || !status.path) {
      return { ok: false as const, message: "Local database is not connected." };
    }
    shell.showItemInFolder(status.path);
    return { ok: true as const };
  });
  ipcMain.handle("localDb:getSyncMeta", (_event, key: string) => {
    try {
      return getSyncMeta(key);
    } catch (err: unknown) {
      if (isLocalDbUnavailable(err)) return null;
      throw err;
    }
  });
  ipcMain.handle(
    "localDb:setSyncMeta",
    (_event, key: string, value: string) => {
      setSyncMeta(key, value);
      return { ok: true as const };
    },
  );

  ipcMain.handle("localDb:upsertBrands", (_event, rows: Brand[]) => {
    upsertBrandsLocal(rows);
    return { ok: true as const };
  });
  ipcMain.handle("localDb:upsertCategories", (_event, rows: Category[]) => {
    upsertCategoriesLocal(rows);
    return { ok: true as const };
  });
  ipcMain.handle("localDb:upsertUnits", (_event, rows: UnitListItem[]) => {
    upsertUnitsLocal(rows);
    return { ok: true as const };
  });
  ipcMain.handle(
    "localDb:upsertVendorGroups",
    (_event, rows: VendorGroup[]) => {
      upsertVendorGroupsLocal(rows);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertWarehouses",
    (_event, rows: WarehouseListItem[]) => {
      upsertWarehousesLocal(rows);
      return { ok: true as const };
    },
  );
  ipcMain.handle("localDb:upsertProducts", (_event, rows: ProductDetail[]) => {
    upsertProductsLocal(rows);
    return { ok: true as const };
  });
  ipcMain.handle(
    "localDb:upsertProductSkus",
    (_event, rows: ProductSkuDetail[]) => {
      upsertProductSkusLocal(rows);
      return { ok: true as const };
    },
  );
  ipcMain.handle("localDb:upsertVendors", (_event, rows: VendorDetail[]) => {
    upsertVendorsLocal(rows);
    return { ok: true as const };
  });
  ipcMain.handle("localDb:upsertVendorSkus", (_event, rows: VendorSku[]) => {
    upsertVendorSkusLocal(rows);
    return { ok: true as const };
  });
  ipcMain.handle(
    "localDb:upsertPurchaseOrders",
    (_event, rows: PurchaseOrderDetail[]) => {
      upsertPurchaseOrdersLocal(rows);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertStockRows",
    (_event, rows: WarehouseStockRow[]) => {
      upsertStockRowsLocal(rows);
      return { ok: true as const };
    },
  );

  ipcMain.handle("localDb:upsertVendor", (_event, detail: VendorDetail) => {
    upsertVendorLocal(detail);
    return { ok: true as const };
  });
  ipcMain.handle("localDb:upsertVendorSku", (_event, row: VendorSku) => {
    upsertVendorSkuLocal(row);
    return { ok: true as const };
  });
  ipcMain.handle("localDb:deactivateVendorSku", (_event, id: string) => {
    deactivateVendorSkuLocal(id);
    return { ok: true as const };
  });
  ipcMain.handle("localDb:upsertProduct", (_event, detail: ProductDetail) => {
    upsertProductLocal(detail);
    return { ok: true as const };
  });
  ipcMain.handle(
    "localDb:upsertProductSku",
    (_event, row: ProductSkuDetail) => {
      upsertProductSkuLocal(row);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertPurchaseOrder",
    (_event, detail: PurchaseOrderDetail) => {
      upsertPurchaseOrderLocal(detail);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertGoodsReceipt",
    (_event, detail: GoodsReceiptDetail) => {
      upsertGoodsReceiptLocal(detail);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertGoodsReceipts",
    (_event, rows: GoodsReceiptDetail[]) => {
      upsertGoodsReceiptsLocal(rows);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertInventoryOut",
    (_event, detail: InventoryOutDetail) => {
      upsertInventoryOutLocal(detail);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertInventoryOuts",
    (_event, rows: InventoryOutDetail[]) => {
      upsertInventoryOutsLocal(rows);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertInventoryAdjustments",
    (_event, rows: InventoryAdjustmentDetail[]) => {
      upsertInventoryAdjustmentsLocal(rows);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertInventoryOutReturns",
    (_event, rows: InventoryOutReturnDetail[]) => {
      upsertInventoryOutReturnsLocal(rows);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertInventoryOutReturn",
    (_event, detail: InventoryOutReturnDetail) => {
      upsertInventoryOutReturnLocal(detail);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertSales",
    (_event, rows: SaleDetail[]) => {
      upsertSalesLocal(rows);
      return { ok: true as const };
    },
  );
  ipcMain.handle("localDb:upsertSale", (_event, detail: SaleDetail) => {
    upsertSaleLocal(detail);
    return { ok: true as const };
  });
  ipcMain.handle("localDb:upsertSaleDraft", (_event, detail: SaleDetail) => {
    upsertSaleDraftLocal(detail);
    return { ok: true as const };
  });
  ipcMain.handle("localDb:deleteSaleDraft", (_event, id: string) => ({
    ok: deleteSaleDraftLocal(id),
  }));
  ipcMain.handle("localDb:countDraftSales", () => countDraftSalesLocal());
  ipcMain.handle(
    "localDb:countHeldBillsForCashier",
    (_event, userId: string, excludeSaleId?: string | null) =>
      countHeldBillsForCashierLocal(userId, excludeSaleId),
  );
  ipcMain.handle("localDb:openCartHasProducts", (_event, userId: string) =>
    openCartHasProductsLocal(userId),
  );
  ipcMain.handle("localDb:clearCashierDrafts", (_event, userId: string) => ({
    ok: true as const,
    cleared: clearCashierDraftsLocal(userId),
  }));
  ipcMain.handle(
    "localDb:getDraftSaleReservedQty",
    (
      _event,
      warehouseId: string,
      productSkuId: string,
      excludeSaleId?: string | null,
    ) =>
      getDraftSaleReservedQtyLocal(warehouseId, productSkuId, excludeSaleId),
  );
  ipcMain.handle(
    "localDb:getPosAvailableForSale",
    (
      _event,
      warehouseId: string,
      productSkuId: string,
      excludeSaleId?: string | null,
    ) => getPosAvailableForSaleLocal(warehouseId, productSkuId, excludeSaleId),
  );
  ipcMain.handle(
    "localDb:upsertVendorReturn",
    (_event, detail: VendorReturnDetail) => {
      upsertVendorReturnLocal(detail);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertVendorReturns",
    (_event, rows: VendorReturnDetail[]) => {
      upsertVendorReturnsLocal(rows);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertInventoryMovements",
    (_event, rows: InventoryMovementListItem[]) => {
      upsertInventoryMovementsLocal(rows);
      return { ok: true as const };
    },
  );

  ipcMain.handle(
    "localDb:listProducts",
    (_event, query: ProductListQuery = {}) => listProductsLocal(query),
  );
  ipcMain.handle(
    "localDb:listVendors",
    (_event, query: VendorListQuery = {}) => listVendorsLocal(query),
  );
  ipcMain.handle(
    "localDb:listPurchaseOrders",
    (_event, query: PurchaseOrderListQuery = {}) =>
      listPurchaseOrdersLocal(query),
  );
  ipcMain.handle(
    "localDb:listGoodsReceipts",
    (_event, query: GoodsReceiptListQuery = {}) =>
      listGoodsReceiptsLocal(query),
  );
  ipcMain.handle(
    "localDb:upsertVendorLedgerEntriesFromPull",
    (
      _event,
      entries: import("@blackbox/shared").VendorLedgerEntry[],
    ) => {
      upsertVendorLedgerEntriesFromPull(entries);
      return { ok: true as const };
    },
  );
  ipcMain.handle("localDb:getVendorLedger", (_event, vendorId: string) =>
    getVendorLedgerLocal(vendorId),
  );
  ipcMain.handle(
    "localDb:listVendorPayments",
    (_event, query: VendorPaymentListQuery = {}) =>
      listVendorPaymentsLocal(query),
  );
  ipcMain.handle(
    "localDb:listVendorCredits",
    (_event, query: VendorCreditQuery = {}) => listVendorCreditsLocal(query),
  );
  ipcMain.handle("localDb:listPoNumbers", () => listPoNumbersLocal());
  ipcMain.handle("localDb:listSkuCodes", () => listSkuCodesLocal());
  ipcMain.handle("localDb:listReceiptNumbers", () =>
    listReceiptNumbersLocal(),
  );
  ipcMain.handle("localDb:listOutNumbers", () => listOutNumbersLocal());
  ipcMain.handle("localDb:listOutReturnNumbers", () =>
    listOutReturnNumbersLocal(),
  );
  ipcMain.handle("localDb:listSaleNumbers", () => listSaleNumbersLocal());
  ipcMain.handle("localDb:listHoldNumbers", () => listHoldNumbersLocal());
  ipcMain.handle(
    "localDb:allocateDocumentNumber",
    (
      _event,
      input: {
        documentType: DocumentCounterType;
        tenantName: string;
        deviceCode: string;
      },
    ) => allocateDocumentNumberLocal(input),
  );
  ipcMain.handle(
    "localDb:peekDocumentNumber",
    (
      _event,
      input: {
        documentType: DocumentCounterType;
        tenantName: string;
        deviceCode: string;
      },
    ) => peekDocumentNumberLocal(input),
  );
  ipcMain.handle(
    "localDb:listInventoryOuts",
    (_event, query: InventoryOutListQuery = {}) =>
      listInventoryOutsLocal(query),
  );
  ipcMain.handle(
    "localDb:listInventoryOutReturns",
    (_event, query: InventoryOutReturnListQuery = {}) =>
      listInventoryOutReturnsLocal(query),
  );
  ipcMain.handle(
    "localDb:listSales",
    (_event, query: SaleListQuery = {}) => listSalesLocal(query),
  );
  ipcMain.handle(
    "localDb:listSaleRegister",
    (_event, query: SaleRegisterQuery = {}) => listSaleRegisterLocal(query),
  );
  ipcMain.handle(
    "localDb:getCurrentTill",
    (_event, userId: string) => getCurrentTillLocal(userId),
  );
  ipcMain.handle(
    "localDb:getLatestTillSession",
    (_event, userId: string) => getLatestTillSessionLocal(userId),
  );
  ipcMain.handle(
    "localDb:listTills",
    (_event, query: { status?: TillStatus; userId?: string } = {}) =>
      listTillsLocal(query),
  );
  ipcMain.handle(
    "localDb:openTill",
    (
      _event,
      input: {
        userId: string;
        userName: string;
        tillUsername: string;
        body: OpenTillRequest;
        requireApproval: boolean;
        funderUserId?: string;
        funderName?: string;
      },
    ) => openTillLocal(input),
  );
  ipcMain.handle(
    "localDb:approveTill",
    (
      _event,
      input: { id: string; managerId: string; managerName: string },
    ) => approveTillLocal(input),
  );
  ipcMain.handle(
    "localDb:withdrawTill",
    (
      _event,
      input: {
        id: string;
        managerId: string;
        managerName: string;
        body: WithdrawTillRequest;
      },
    ) => withdrawTillLocal(input),
  );
  ipcMain.handle(
    "localDb:collectCashTill",
    (
      _event,
      input: {
        id: string;
        managerId: string;
        managerName: string;
        body: WithdrawTillRequest;
      },
    ) => collectCashLocal(input),
  );
  ipcMain.handle(
    "localDb:collectCashByAmount",
    (
      _event,
      input: {
        userId: string;
        userName: string;
        amount: number;
        supervisorUserId?: string;
        collectedByName?: string;
        reason?: string | null;
      },
    ) => collectCashByAmountLocal(input),
  );
  ipcMain.handle(
    "localDb:injectCashTill",
    (
      _event,
      input: {
        id: string;
        managerId: string;
        managerName: string;
        fundedByUserId: string;
        fundedByName: string;
        amount: number;
      },
    ) => injectCashLocal(input),
  );
  ipcMain.handle(
    "localDb:closeTill",
    (
      _event,
      input: {
        userId: string;
        userName: string;
      },
    ) => closeTillLocal(input),
  );
  ipcMain.handle(
    "localDb:reopenTill",
    (
      _event,
      input: {
        id: string;
        managerId: string;
        managerName: string;
        body: ReopenTillRequest;
      },
    ) => reopenTillLocal(input),
  );
  ipcMain.handle(
    "localDb:upsertTillSession",
    (_event, detail: TillSessionDetail) => {
      upsertTillSessionLocal(detail);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:appendPendingActivityLog",
    (
      _event,
      input: { id: string; payload: import("@blackbox/shared").CreateActivityLogRequest },
    ) => {
      appendPendingActivityLog(input.id, input.payload);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:appendLocalActivityLog",
    (_event, item: import("@blackbox/shared").ActivityLogItem) => {
      appendLocalActivityLog(item);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:upsertActivityLogsFromPull",
    (_event, items: import("@blackbox/shared").ActivityLogItem[]) => {
      upsertActivityLogsFromPull(items);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:listLocalActivityLogs",
    (_event, query: import("@blackbox/shared").ActivityLogListQuery = {}) =>
      listLocalActivityLogs(query),
  );
  ipcMain.handle(
    "localDb:markActivityLogSynced",
    (_event, id: string) => {
      markActivityLogSynced(id);
      return { ok: true as const };
    },
  );
  ipcMain.handle("localDb:listPendingActivityLogs", () =>
    listPendingActivityLogs(),
  );
  ipcMain.handle(
    "localDb:deletePendingActivityLog",
    (_event, id: string) => {
      deletePendingActivityLog(id);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:assertTillCanPostSale",
    (
      _event,
      input: {
        userId: string;
        skipForManager?: boolean;
        cashPaymentTotal: number;
      },
    ) => {
      assertTillCanPostSaleLocal(input);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:applyTillCashFromSale",
    (
      _event,
      input: {
        userId: string;
        skipForManager?: boolean;
        cashPaymentTotal: number;
      },
    ) => {
      applyTillCashFromSaleLocal(input);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:applyTillCashRefund",
    (
      _event,
      input: {
        userId: string;
        skipForManager?: boolean;
        refundAmount: number;
      },
    ) => {
      applyTillCashRefundLocal(input);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:applyTillReturnCreditOnSale",
    (
      _event,
      input: {
        userId: string;
        skipForManager?: boolean;
        cashPaymentTotal: number;
        cashBackFromCredit: number;
      },
    ) => {
      applyTillReturnCreditOnSaleLocal(input);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:assertTillCanPayRefund",
    (
      _event,
      input: {
        userId: string;
        skipForManager?: boolean;
        refundAmount: number;
      },
    ) => {
      assertTillCanPayRefundLocal(input);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:inventoryOutReturnableQuantity",
    (_event, warehouseId: string, productSkuId: string) =>
      inventoryOutReturnableQuantityLocal(warehouseId, productSkuId),
  );
  ipcMain.handle(
    "localDb:applyInventoryOutBalanceDelta",
    (
      _event,
      warehouseId: string,
      productSkuId: string,
      deltaQty: number,
      unitCost: number,
    ) => {
      applyInventoryOutBalanceDeltaLocal(
        warehouseId,
        productSkuId,
        deltaQty,
        unitCost,
      );
      return { ok: true as const };
    },
  );
  ipcMain.handle("localDb:getDashboardSummary", () =>
    getDashboardSummaryLocal(),
  );
  ipcMain.handle(
    "localDb:getCashierDashboardSummary",
    (_event, userId: string) => getCashierDashboardSummaryLocal(userId),
  );
  ipcMain.handle("localDb:getOwnerCashBalance", (_event, ownerUserId: string) =>
    getOwnerCashBalanceLocal(ownerUserId),
  );
  ipcMain.handle(
    "localDb:getManagerDashboardSummary",
    (_event, userId: string, seeAll?: boolean, managerName?: string) =>
      getManagerDashboardSummaryLocal(
        userId,
        Boolean(seeAll),
        managerName ?? "",
      ),
  );
  ipcMain.handle(
    "localDb:getCashFlow",
    (
      _event,
      query: {
        userId: string;
        managerName: string;
        seeAll: boolean;
        from: string;
        to: string;
      },
    ) => getCashFlowLocal(query),
  );
  ipcMain.handle(
    "localDb:listManagerStockOverview",
    (_event, query: ManagerStockOverviewQuery) =>
      listManagerStockOverviewLocal(query),
  );
  ipcMain.handle(
    "localDb:listBrands",
    (_event, status?: EntityStatusFilter) => listBrandsLocal(status),
  );
  ipcMain.handle("localDb:getBrand", (_event, id: string) => getBrandLocal(id));
  ipcMain.handle(
    "localDb:listCategories",
    (_event, status?: EntityStatusFilter) => listCategoriesLocal(status),
  );
  ipcMain.handle("localDb:getCategory", (_event, id: string) =>
    getCategoryLocal(id),
  );
  ipcMain.handle(
    "localDb:listVendorGroups",
    (_event, status?: EntityStatusFilter) => listVendorGroupsLocal(status),
  );
  ipcMain.handle("localDb:getVendorGroup", (_event, id: string) =>
    getVendorGroupLocal(id),
  );
  ipcMain.handle(
    "localDb:listWarehouses",
    (_event, status?: EntityStatusFilter) => listWarehousesLocal(status),
  );
  ipcMain.handle("localDb:getWarehouse", (_event, id: string) =>
    getWarehouseLocal(id),
  );
  ipcMain.handle("localDb:listUnits", () => listUnitsLocal());
  ipcMain.handle("localDb:getProduct", (_event, id: string) =>
    getProductLocal(id),
  );
  ipcMain.handle("localDb:getProductProfile", (_event, id: string) =>
    getProductProfileLocal(id),
  );
  ipcMain.handle("localDb:getVendor", (_event, id: string) =>
    getVendorLocal(id),
  );
  ipcMain.handle("localDb:getVendorProfile", (_event, id: string) =>
    getVendorProfileLocal(id),
  );
  ipcMain.handle(
    "localDb:listVendorSkus",
    (
      _event,
      vendorId: string,
      q?: string,
      warehouseId?: string,
    ) =>
      listVendorSkusLocal(vendorId, {
        q,
        warehouseId,
        activeOnly: true,
      }),
  );
  ipcMain.handle("localDb:getSku", (_event, id: string) => getSkuLocal(id));
  ipcMain.handle("localDb:getVendorSku", (_event, id: string) =>
    getVendorSkuLocal(id),
  );
  ipcMain.handle(
    "localDb:applyPurchaseAvgCost",
    (
      _event,
      productSkuId: string,
      inventoryDelta: number,
      receivingUnitCost: number,
      unitsPerPurchaseUnit: number,
    ) =>
      applyPurchaseAvgCostLocal(
        productSkuId,
        inventoryDelta,
        receivingUnitCost,
        unitsPerPurchaseUnit,
      ),
  );
  ipcMain.handle("localDb:getSkuProfile", (_event, id: string) =>
    getSkuProfileLocal(id),
  );
  ipcMain.handle(
    "localDb:searchSkus",
    (_event, q?: string, warehouseId?: string) =>
      searchSkusLocal(q, warehouseId),
  );
  ipcMain.handle(
    "localDb:getSkuByBarcode",
    (
      _event,
      barcode: string,
      warehouseId: string,
      balanceSource?: "stock" | "pos",
      excludeDraftSaleId?: string | null,
    ) =>
      getSkuByBarcodeLocal(
        barcode,
        warehouseId,
        balanceSource ?? "stock",
        excludeDraftSaleId,
      ),
  );
  ipcMain.handle("localDb:lookupSkuByBarcode", (_event, barcode: string) =>
    lookupSkuByBarcodeLocal(barcode),
  );
  ipcMain.handle("localDb:lookupSkuByCode", (_event, sku: string) =>
    lookupSkuByCodeLocal(sku),
  );
  ipcMain.handle("localDb:listSkuBarcodes", (_event, skuId: string) =>
    listSkuBarcodesLocal(skuId),
  );
  ipcMain.handle(
    "localDb:upsertSkuBarcode",
    (_event, row: import("@blackbox/shared").SkuBarcode) => {
      upsertSkuBarcodeLocal(row);
    },
  );
  ipcMain.handle(
    "localDb:deleteSkuBarcode",
    (_event, id: string, productSkuId: string) => {
      deleteSkuBarcodeLocal(id, productSkuId);
    },
  );
  ipcMain.handle("localDb:getPurchaseOrder", (_event, id: string) =>
    getPurchaseOrderLocal(id),
  );
  ipcMain.handle("localDb:getReceivingDraft", (_event, poId: string) =>
    getReceivingDraftLocal(poId),
  );
  ipcMain.handle("localDb:getGoodsReceipt", (_event, id: string) =>
    getGoodsReceiptLocal(id),
  );
  ipcMain.handle("localDb:getInventoryOut", (_event, id: string) =>
    getInventoryOutLocal(id),
  );
  ipcMain.handle("localDb:getInventoryOutReturn", (_event, id: string) =>
    getInventoryOutReturnLocal(id),
  );
  ipcMain.handle("localDb:getSale", (_event, id: string) => getSaleLocal(id));
  ipcMain.handle("localDb:listPendingFbrSales", () =>
    listPendingFbrSalesLocal(),
  );
  ipcMain.handle(
    "localDb:resolveSaleByNumber",
    (_event, saleNumber: string) => resolveSaleByNumberLocal(saleNumber),
  );
  ipcMain.handle(
    "localDb:listSaleReturns",
    (_event, query?: SaleReturnListQuery) => listSaleReturnsLocal(query),
  );
  ipcMain.handle("localDb:getSaleReturn", (_event, id: string) =>
    getSaleReturnLocal(id),
  );
  ipcMain.handle(
    "localDb:getReturnableSaleLines",
    (_event, saleId: string) => getReturnableSaleLinesLocal(saleId),
  );
  ipcMain.handle("localDb:upsertSaleReturn", (_event, detail: SaleReturnDetail) => {
    upsertSaleReturnLocal(detail);
    return { ok: true as const };
  });
  ipcMain.handle(
    "localDb:lookupSaleReturn",
    (_event, returnNumber: string) => lookupSaleReturnLocal(returnNumber),
  );
  ipcMain.handle(
    "localDb:resolveSaleReturnByNumber",
    (_event, returnNumber: string) =>
      resolveSaleReturnByNumberLocal(returnNumber),
  );
  ipcMain.handle(
    "localDb:getSaleReturnCreditForSale",
    (_event, saleId: string) => getSaleReturnCreditForSaleLocal(saleId),
  );
  ipcMain.handle(
    "localDb:completeSaleReturnStandalone",
    (
      _event,
      input: {
        returnId: string;
        userId: string;
        userName: string;
        refundAmount?: number;
      },
    ) =>
      // One transaction: the voucher status check runs first, and till cash is
      // only taken if the voucher is still pending (no double payout).
      getLocalDb().transaction(() => {
        const detail = completeSaleReturnStandaloneLocal(input);
        if (input.refundAmount != null) {
          applyTillCashRefundLocal({
            userId: input.userId,
            refundAmount: input.refundAmount,
          });
        }
        return detail;
      })(),
  );
  ipcMain.handle(
    "localDb:completeSaleReturnWithSale",
    (
      _event,
      input: {
        returnId: string;
        saleId: string;
        userId: string;
        userName: string;
      },
    ) => completeSaleReturnWithSaleLocal(input),
  );
  ipcMain.handle("localDb:listSaleReturnNumbers", () =>
    listSaleReturnNumbersLocal(),
  );
  ipcMain.handle(
    "localDb:listVendorReturns",
    (_event, query?: VendorReturnListQuery) => listVendorReturnsLocal(query),
  );
  ipcMain.handle("localDb:getVendorReturn", (_event, id: string) =>
    getVendorReturnLocal(id),
  );
  ipcMain.handle(
    "localDb:listPendingVendorReturns",
    (_event, vendorId: string) => listPendingVendorReturnsLocal(vendorId),
  );
  ipcMain.handle(
    "localDb:lastPurchaseCost",
    (_event, vendorId: string, productSkuId: string) =>
      lastPurchaseCostLocal(vendorId, productSkuId),
  );
  ipcMain.handle(
    "localDb:vendorReturnableQuantity",
    (
      _event,
      vendorId: string,
      productSkuId: string,
      warehouseId: string,
    ) =>
      vendorReturnableQuantityLocal(vendorId, productSkuId, warehouseId),
  );
  ipcMain.handle(
    "localDb:inventoryInOutReport",
    (_event, dateFrom: string, dateTo: string) =>
      listInventoryInOutReportLocal(dateFrom, dateTo),
  );
  ipcMain.handle(
    "localDb:taxReportSummary",
    (
      _event,
      dateFrom: string,
      dateTo: string,
      vendorId?: string | null,
      taxKind?: import("@blackbox/shared").TaxReportKind,
    ) => getTaxReportSummaryLocal(dateFrom, dateTo, vendorId, taxKind),
  );
  ipcMain.handle(
    "localDb:report",
    (_event, query: import("@blackbox/shared").ReportQuery) => runReportLocal(query),
  );
  ipcMain.handle("localDb:reportFilters", () => listSalesReportFiltersLocal());

  ipcMain.handle("app:getVersion", () => app.getVersion());
  ipcMain.handle(
    "print:page",
    (
      event,
      options: { widthMicrons: number; heightMicrons: number; silent?: boolean },
    ) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win) return false;
      const width = Math.round(options.widthMicrons);
      const height = Math.round(options.heightMicrons);
      // Silent slips never show a dialog: configured receipt printer (Till → Printer settings), else the OS default printer.
      const receiptPrinter = options.silent
        ? loadPosPrinterSettings().printerName.trim()
        : "";
      const printOptions = {
        silent: options.silent === true,
        ...(receiptPrinter ? { deviceName: receiptPrinter } : {}),
        printBackground: true,
        preferCSSPageSize: true,
        scaleFactor: 100,
        margins: { marginType: "none" as const },
        pageSize: { width, height },
      };
      return new Promise<boolean>((resolve) => {
        win.webContents.print(printOptions, (success) => {
          resolve(success);
        });
      });
    },
  );
  ipcMain.handle("identity:getComputerName", () => getComputerName());
  ipcMain.handle("identity:getFingerprint", () => getOrCreateFingerprint());
  ipcMain.handle("identity:getStableFingerprint", () =>
    getStableMachineFingerprint(),
  );
  ipcMain.handle("identity:persistFingerprint", (_event, fingerprint: string) => {
    persistFingerprint(fingerprint);
    return { ok: true as const };
  });
  ipcMain.handle("identity:get", () => readIdentity());
  ipcMain.handle(
    "identity:bind",
    (_event, identity: DeviceIdentity) => {
      writeIdentity({
        ...identity,
        instanceId: identity.instanceId || crypto.randomUUID(),
      });
      reopenLocalDb();
      resetStalePushing();
      return { ok: true as const, path: getLocalDbStatus().connected ? getLocalDbStatus() : null };
    },
  );
  ipcMain.handle("sync:listOutbox", (_event, limit?: number) => {
    try {
      requeueRejectedCashOnce();
      requeueRejectedSalesAndTillsOnce();
      requeueRejectedVendorExpensesOnce();
      requeueRejectedVendorLedgerOnce();
      enqueueExistingTillsOnce();
    } catch {
      // The next sync retries until the local database is open.
    }
    try {
      return listPendingOutbox(limit ?? 100);
    } catch (err: unknown) {
      if (isLocalDbUnavailable(err)) return [];
      throw err;
    }
  });
  ipcMain.handle(
    "sync:listOutboxForEntity",
    (_event, entityType: string, entityId: string) =>
      listPendingOutboxForEntity(entityType, entityId),
  );
  ipcMain.handle("sync:markPushing", (_event, ids: string[]) => {
    markOutboxPushing(ids);
    return { ok: true as const };
  });
  ipcMain.handle(
    "sync:markAcked",
    (_event, changeId: string, seq?: string) => {
      markOutboxAcked(changeId, seq);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "sync:markPending",
    (_event, changeId: string, error: string) => {
      markOutboxPending(changeId, error);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "sync:markRejected",
    (_event, changeId: string, error: string) => {
      markOutboxRejected(changeId, error);
      return { ok: true as const };
    },
  );
  ipcMain.handle("sync:pullCursor", (_event, stream: string) => {
    try {
      return getPullCursor(stream);
    } catch (err: unknown) {
      if (isLocalDbUnavailable(err)) return "0";
      throw err;
    }
  });
  ipcMain.handle(
    "sync:applyPull",
    (
      _event,
      payload: {
        changes: import("@blackbox/shared").SyncChangeDto[];
        nextCursor: string;
        stream: string;
        bootstrapOnly?: boolean;
      },
    ) => {
      if (payload.bootstrapOnly) {
        applyBootstrapBatch(
          payload.changes.map((change) => ({
            entityType: change.entityType,
            entityId: change.entityId,
            payload: change.payload,
          })),
        );
        return { ok: true as const };
      }
      applyPullBatch(payload.changes, payload.nextCursor, payload.stream);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "sync:applyCashLedgerBootstrap",
    (
      _event,
      items: Array<{
        entityType: import("@blackbox/shared").SyncEntityType;
        entityId: string;
        payload: Record<string, unknown>;
      }>,
    ) => {
      applyBootstrapBatch(items);
      return { ok: true as const };
    },
  );
  ipcMain.handle("sync:pendingCount", () => {
    try {
      return pendingOutboxCount();
    } catch (err: unknown) {
      if (isLocalDbUnavailable(err)) return 0;
      throw err;
    }
  });
  ipcMain.handle(
    "sync:enqueue",
    (
      _event,
      input: Parameters<typeof enqueueOutbox>[0],
    ) => ({ changeId: enqueueOutbox(input) }),
  );
  ipcMain.handle(
    "sync:commit",
    (
      _event,
      input: Parameters<typeof commitLocalMutation>[0],
    ) => ({ changeId: commitLocalMutation(input) }),
  );
  ipcMain.handle(
    "sync:seedEntityVersions",
    (
      _event,
      items: Array<{
        entityType: string;
        entityId: string;
        entityVersion: number;
      }>,
    ) => {
      seedLocalEntityVersions(items);
      return { ok: true as const };
    },
  );
  ipcMain.handle(
    "localDb:resolveCanonicalEntityId",
    (_event, input: CanonicalEntityLookup) =>
      resolveCanonicalEntityId(input),
  );

  ipcMain.handle(
    "totp:verifySupervisorCode",
    (_event, code: string, options?: { managerOnly?: boolean; ownerOnly?: boolean }) =>
      verifySupervisorTotpCode(code, options),
  );
  ipcMain.handle(
    "localDb:replaceSupervisorTotp",
    (
      _event,
      entries: Array<{
        userId: string;
        secretBase32: string;
        displayName: string;
        roleKey: string;
        ownerApprover: boolean;
      }>,
    ) => {
      replaceSupervisorTotpLocal(
        entries.map((entry) => ({
          ...entry,
          ownerApprover: entry.ownerApprover === true,
        })),
      );
      return { ok: true as const };
    },
  );
  ipcMain.handle("localDb:listSupervisorTotpUsers", () =>
    listSupervisorTotpUsersLocal(),
  );
  ipcMain.handle("localDb:hasSupervisorTotp", () => hasSupervisorTotpLocal());

  registerPosHandlers(ipcMain, () => appMainWindow);
}

app.disableHardwareAcceleration();

function shutdownLocalDbOnSignal(): void {
  closeLocalDb();
}

process.once("SIGTERM", shutdownLocalDbOnSignal);
process.once("SIGINT", shutdownLocalDbOnSignal);

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = appMainWindow;
    if (!win) return;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
  });
}

// Avoid ERR_CONNECTION_RESET on ISP middleboxes that drop fragmented Post-Quantum TLS ClientHello
// packets or UDP 443 QUIC traffic, and prefer IPv4 DNS answers on flaky IPv6 resolvers.
dns.setDefaultResultOrder("ipv4first");
app.commandLine.appendSwitch("disable-quic");
app.commandLine.appendSwitch("disable-features", "UseMLKEM,PostQuantumKyber");

if (gotSingleInstanceLock) app.whenReady().then(() => {
  try {
    initLocalDb();
  } catch (err: unknown) {
    recordLocalDbInitError(err);
    console.error("[localDb] failed to initialize", err);
  }

  const status = getLocalDbStatus();
  if (status.connected) {
    console.log(
      `[localDb] connected ${status.path} (${status.migrationsApplied} migrations, latest ${status.latestMigration ?? "none"})`,
    );
  } else {
    console.error(`[localDb] not connected: ${status.error}`);
  }

  registerIpc();
  registerApiBridgeIpc();
  logRendererApiNetErrors();
  createWindow();
  startSilentUpdates();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  closeLocalDb();
});
