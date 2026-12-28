import {
  PERMISSIONS as permissionsList,
  PERMISSION_DESCRIPTIONS as permissionDescriptions,
  isPermission as checkIsPermission,
} from "./permissions";
import type { Permission } from "./permissions";

import {
  DEFAULT_ROLES as defaultRolesList,
  DEFAULT_ROLE_NAMES as defaultRoleNames,
  isDefaultRole as checkIsDefaultRole,
} from "./roles";
import type { DefaultRole } from "./roles";

import { DEFAULT_ROLE_PERMISSIONS as defaultRolePermissions } from "./seeds";

import {
  DEVICE_STATUSES as deviceStatuses,
  OFFLINE_AUTHORIZATION_DAYS_DEFAULT as offlineAuthorizationDaysDefault,
  ACCESS_TOKEN_TTL_SECONDS as accessTokenTtlSeconds,
  REFRESH_TOKEN_TTL_SECONDS as refreshTokenTtlSeconds,
} from "./devices";

import {
  BUSINESS_TYPES as businessTypesList,
  BUSINESS_TYPE_LABELS as businessTypeLabels,
  isBusinessType as checkIsBusinessType,
  COUNTRIES as countriesList,
  COUNTRY_CODES as countryCodesList,
  isCountryCode as checkIsCountryCode,
  CURRENCIES as currenciesList,
  CURRENCY_CODES as currencyCodesList,
  isCurrencyCode as checkIsCurrencyCode,
  DEFAULT_CURRENCY_BY_COUNTRY as defaultCurrencyByCountry,
} from "./onboarding";

import {
  PERSON_NAME_PATTERN as personNamePattern,
  USERNAME_PATTERN as usernamePattern,
  EMAIL_PATTERN as emailPattern,
  PHONE_11_DIGIT_PATTERN as phone11DigitPattern,
  PERSON_NAME_MESSAGE as personNameMessage,
  USERNAME_MESSAGE as usernameMessage,
  EMAIL_MESSAGE as emailMessage,
  PHONE_11_DIGIT_MESSAGE as phone11DigitMessage,
  USERNAME_MIN_LENGTH as usernameMinLength,
  personNameError as checkPersonNameError,
  usernameError as checkUsernameError,
  emailError as checkEmailError,
  phone11DigitError as checkPhone11DigitError,
  livePersonNameError as checkLivePersonNameError,
  liveUsernameError as checkLiveUsernameError,
  liveEmailError as checkLiveEmailError,
  livePhone11DigitError as checkLivePhone11DigitError,
  livePasswordError as checkLivePasswordError,
  normalizeStoredText as normalizeStoredTextFn,
  normalizeOptionalStoredText as normalizeOptionalStoredTextFn,
} from "./validation";

import {
  ENTITY_STATUSES as entityStatusesList,
  ENTITY_STATUS_FILTERS as entityStatusFiltersList,
  UNIT_TYPES as unitTypesList,
  INVENTORY_MOVEMENT_TYPES as inventoryMovementTypesList,
  INVENTORY_ADJUSTMENT_LOCATIONS as inventoryAdjustmentLocationsList,
  INVENTORY_ADJUSTMENT_REASONS as inventoryAdjustmentReasonsList,
  INVENTORY_ADJUSTMENT_REASON_LABELS as inventoryAdjustmentReasonLabels,
  INVENTORY_ADJUSTMENT_LOCATION_LABELS as inventoryAdjustmentLocationLabels,
  PURCHASE_ORDER_STATUSES as purchaseOrderStatusesList,
  GOODS_RECEIPT_STATUSES as goodsReceiptStatusesList,
  VENDOR_RETURN_STATUSES as vendorReturnStatusesList,
  VENDOR_RETURN_REASONS as vendorReturnReasonsList,
  VENDOR_RETURN_REASON_LABELS as vendorReturnReasonLabels,
  VENDOR_RETURN_SETTLEMENTS as vendorReturnSettlementsList,
  VENDOR_RETURN_SETTLEMENT_LABELS as vendorReturnSettlementLabels,
  VENDOR_CONTACT_TYPES as vendorContactTypesList,
  VENDOR_LEDGER_ENTRY_TYPES as vendorLedgerEntryTypesList,
  PAYMENT_TERMS as paymentTermsList,
  PAYMENT_TERMS_LABELS as paymentTermsLabels,
  PRODUCT_TYPES as productTypesList,
  PRODUCT_TYPE_LABELS as productTypeLabels,
  DEMO_STORE_TENANT_ID as demoStoreTenantId,
} from "./inventory";

export type { Permission, DefaultRole };
export type {
  AuthClient,
  AuthUser,
  AuthTokens,
  AuthResponse,
  SignupTenantRequest,
  PlatformLoginRequest,
  PlatformLoginResponse,
  PlatformTenantOwner,
  PlatformTenantSummary,
  UpdatePlatformTenantRequest,
  ResetPlatformOwnerPasswordRequest,
  ResetPlatformOwnerPasswordResponse,
  LoginRequest,
  RefreshRequest,
  LogoutRequest,
  ForgotPasswordRequest,
  ResetPasswordRequest,
  MessageResponse,
  JwtPayload,
} from "./auth";
export { SESSION_ALREADY_ACTIVE_ON_OTHER_DEVICE_MESSAGE } from "./auth";
export type {
  SupervisorRoleKey,
  TotpEnrollStartResponse,
  TotpStatusResponse,
  TotpSupervisorCacheEntry,
  TotpSupervisorCacheResponse,
  TotpVerifySupervisorCodeResult,
} from "./totp";
export type {
  DeviceStatus,
  Device,
  DeviceUser,
  RegisterDeviceRequest,
} from "./devices";
export {
  SYNC_STREAMS,
  SYNC_OPERATIONS,
  SYNC_PUSH_BATCH_SIZE,
  SYNC_PULL_BATCH_SIZE,
  SYNC_CATALOG_PAGE_SIZE,
  SYNC_CATALOG_SECTIONS,
  SYNC_CASH_LEDGER_SECTIONS,
  SYNC_CATALOG_DOCUMENT_KINDS,
  SYNC_MAX_BODY_BYTES,
  SYNC_MAX_PAYLOAD_BYTES,
  streamForEntity,
} from "./sync";
export type {
  SyncStream,
  SyncOperation,
  SyncEntityType,
  MasterDataEntityType,
  InventoryEntityType,
  PurchasingEntityType,
  SyncChangeInput,
  SyncPushRequest,
  SyncPushItemStatus,
  SyncPushItemResult,
  SyncPushResponse,
  SyncChangeDto,
  SyncPullResponse,
  SyncStreamStatus,
  SyncStatusResponse,
  SyncConflictAckRequest,
  SyncEntityVersionHead,
  SyncEntityVersionHeadsResponse,
  SyncCatalogSection,
  SyncCatalogDocumentKind,
  SyncCatalogPage,
  SyncCatalogReference,
  SyncCatalogProductRow,
  SyncCatalogSalesPage,
  SyncCatalogSaleReturnsPage,
  SyncCatalogActivityLogsPage,
  SyncCatalogInventoryMovementsPage,
  SyncCatalogVendorRow,
  SyncCashLedgerSection,
  SyncCashLedgerBootstrapItem,
  SyncCashLedgerBootstrapPage,
} from "./sync";
export type {
  BusinessType,
  CountryCode,
  CurrencyCode,
  OnboardingBusinessRequest,
  OnboardingLocationRequest,
} from "./onboarding";
export type {
  EntityStatus,
  EntityStatusFilter,
  UnitType,
  InventoryMovementType,
  PurchaseOrderStatus,
  GoodsReceiptStatus,
  DashboardSummary,
  CashierDashboardSummary,
  ManagerStockOverviewRow,
  ManagerStockOverviewQuery,
  PaginatedManagerStockOverview,
  VendorContactType,
  PaymentTerms,
  VendorContactInput,
  RequiredVendorContactInput,
  VendorContact,
  VendorGroup,
  TaxonomyListQuery,
  CreateVendorGroupRequest,
  UpdateVendorGroupRequest,
  VendorListItem,
  VendorDetail,
  CreateVendorRequest,
  UpdateVendorRequest,
  VendorListQuery,
  PaginatedVendors,
  VendorSku,
  CreateVendorSkuRequest,
  UpdateVendorSkuRequest,
  SellUnit,
  OrderUnit,
  SkuSearchResult,
  SkuBarcode,
  CreateSkuBarcodeRequest,
  OpeningStockRequest,
  CreateInventoryAdjustmentRequest,
  InventoryAdjustmentDetail,
  InventoryAdjustmentLocation,
  InventoryAdjustmentReason,
  SkuBarcodeLookupResult,
  SkuDetail,
  SkuSupplier,
  UnitListItem,
  ProductType,
  Brand,
  CreateBrandRequest,
  UpdateBrandRequest,
  Category,
  CreateCategoryRequest,
  UpdateCategoryRequest,
  ProductListItem,
  ProductDetail,
  CreateProductRequest,
  UpdateProductRequest,
  ProductListQuery,
  PaginatedProducts,
  ProductSkuDetail,
  CreateProductSkuRequest,
  UpdateProductSkuRequest,
  ProductSupplierRow,
  WarehouseStockRow,
  StockMovementRow,
  WarehouseListItem,
  CreateWarehouseRequest,
  UpdateWarehouseRequest,
  PurchaseOrderItemRow,
  PurchaseOrderListItem,
  PurchaseOrderDetail,
  CreatePurchaseOrderItemRequest,
  CreatePurchaseOrderRequest,
  UpdatePurchaseOrderRequest,
  UpdatePurchaseOrderItemPriceRequest,
  PurchaseOrderListQuery,
  PaginatedPurchaseOrders,
  ReceivingLineDraft,
  ReceivingDraft,
  CreateGoodsReceiptItemRequest,
  CreateGoodsReceiptRequest,
  GoodsReceiptItemRow,
  GoodsReceiptDetail,
  GoodsReceiptListItem,
  GoodsReceiptListQuery,
  PaginatedGoodsReceipts,
  CreateInventoryOutItemRequest,
  CreateInventoryOutRequest,
  InventoryOutItemRow,
  InventoryOutDetail,
  InventoryOutStatus,
  InventoryOutListItem,
  InventoryOutListQuery,
  PaginatedInventoryOuts,
  INVENTORY_OUT_RETURN_STATUSES,
  CreateInventoryOutReturnItemRequest,
  CreateInventoryOutReturnRequest,
  InventoryOutReturnItemRow,
  InventoryOutReturnDetail,
  InventoryOutReturnStatus,
  InventoryOutReturnListItem,
  InventoryOutReturnListQuery,
  PaginatedInventoryOutReturns,
  VendorReturnStatus,
  VendorReturnReason,
  VendorReturnSettlement,
  CreateVendorReturnItemRequest,
  CreateVendorReturnRequest,
  VendorReturnItemRow,
  VendorReturnDetail,
  VendorReturnListItem,
  VendorReturnListQuery,
  PaginatedVendorReturns,
  PendingVendorReturnLine,
  GoodsReceiptReturnAdjustment,
  VendorLedgerEntryType,
  VENDOR_PAYMENT_METHODS,
  VendorPaymentMethod,
  VendorLedgerEntry,
  VendorLedger,
  RecordVendorPaymentRequest,
  VendorPaymentListItem,
  VendorPaymentListQuery,
  PaginatedVendorPayments,
  VendorCreditSummary,
  VendorCreditLedger,
  VendorCreditQuery,
  InventoryMovementListItem,
  InventoryMovementListQuery,
  PaginatedInventoryMovements,
  InventoryInOutReportQuery,
  InventoryInOutReportBucket,
  InventoryInOutReportDay,
  InventoryInOutReport,
  InventoryInOutDirection,
  InventoryInOutReportClientFilters,
  MasterDataImportFile,
  MasterDataImportError,
  MasterDataImportFileResult,
  MasterDataImportResult,
  MasterDataImportFailure,
  MasterData07ProductSkuColumn,
} from "./inventory";

/** Own bindings so Vite/Rollup CJS interop sees named exports. */
export const PERMISSIONS = permissionsList;
export const PERMISSION_DESCRIPTIONS = permissionDescriptions;
export const isPermission = checkIsPermission;

export const DEFAULT_ROLES = defaultRolesList;
export const DEFAULT_ROLE_NAMES = defaultRoleNames;
export const isDefaultRole = checkIsDefaultRole;

export const DEFAULT_ROLE_PERMISSIONS = defaultRolePermissions;

export const DEVICE_STATUSES = deviceStatuses;
export const OFFLINE_AUTHORIZATION_DAYS_DEFAULT =
  offlineAuthorizationDaysDefault;
export const ACCESS_TOKEN_TTL_SECONDS = accessTokenTtlSeconds;
export const REFRESH_TOKEN_TTL_SECONDS = refreshTokenTtlSeconds;

export const BUSINESS_TYPES = businessTypesList;
export const BUSINESS_TYPE_LABELS = businessTypeLabels;
export const isBusinessType = checkIsBusinessType;
export const COUNTRIES = countriesList;
export const COUNTRY_CODES = countryCodesList;
export const isCountryCode = checkIsCountryCode;
export const CURRENCIES = currenciesList;
export const CURRENCY_CODES = currencyCodesList;
export const isCurrencyCode = checkIsCurrencyCode;
export const DEFAULT_CURRENCY_BY_COUNTRY = defaultCurrencyByCountry;

export const ENTITY_STATUSES = entityStatusesList;
export const ENTITY_STATUS_FILTERS = entityStatusFiltersList;
export const UNIT_TYPES = unitTypesList;
export const INVENTORY_MOVEMENT_TYPES = inventoryMovementTypesList;
export const INVENTORY_ADJUSTMENT_LOCATIONS = inventoryAdjustmentLocationsList;
export const INVENTORY_ADJUSTMENT_REASONS = inventoryAdjustmentReasonsList;
export const INVENTORY_ADJUSTMENT_REASON_LABELS =
  inventoryAdjustmentReasonLabels;
export const INVENTORY_ADJUSTMENT_LOCATION_LABELS =
  inventoryAdjustmentLocationLabels;
export const PURCHASE_ORDER_STATUSES = purchaseOrderStatusesList;
export const GOODS_RECEIPT_STATUSES = goodsReceiptStatusesList;
export const VENDOR_RETURN_STATUSES = vendorReturnStatusesList;
export const VENDOR_RETURN_REASONS = vendorReturnReasonsList;
export const VENDOR_RETURN_REASON_LABELS = vendorReturnReasonLabels;
export const VENDOR_RETURN_SETTLEMENTS = vendorReturnSettlementsList;
export const VENDOR_RETURN_SETTLEMENT_LABELS = vendorReturnSettlementLabels;
export {
  businessInitials,
  productNameSlug,
  nextSequentialCode,
  maxSequentialSuffix,
  vendorCodePrefix,
  poNumberPrefix,
  receiptNumberPrefix,
  outNumberPrefix,
  outReturnNumberPrefix,
  saleNumberPrefix,
  holdNumberPrefix,
  saleReturnNumberPrefix,
  vendorReturnNumberPrefix,
  documentNumberPrefix,
  DOCUMENT_COUNTER_TYPES,
  nextVendorCode,
  nextPoNumber,
  nextReceiptNumber,
  nextOutNumber,
  nextOutReturnNumber,
  nextHoldNumber,
  nextSaleNumber,
  nextSaleReturnNumber,
  nextVendorReturnNumber,
  nextSkuCodeForProduct,
} from "./document-numbers";
export { SALE_REGISTER_KINDS, SALE_REGISTER_STATUSES } from "./sales";
export type { DocumentCounterType } from "./document-numbers";
export type {
  SaleStatus,
  SalePaymentMethod,
  SalePaymentRow,
  SaleLineRow,
  SaleDetail,
  SaleListItem,
  SaleListQuery,
  PaginatedSales,
  SaleRegisterKind,
  SaleRegisterItem,
  SaleRegisterQuery,
  PaginatedSaleRegister,
  CreateSaleLineRequest,
  CreateSalePaymentRequest,
  CreateSaleRequest,
  ReturnableSaleLine,
  SaleReturnLineRow,
  SaleReturnDetail,
  SaleReturnListItem,
  SaleReturnListQuery,
  PaginatedSaleReturns,
  CreateSaleReturnLineRequest,
  CreateSaleReturnRequest,
  SaleReturnStatus,
  SaleReturnCompletionMode,
  SaleReturnLookupSummary,
  ManagerDashboardSummary,
  OwnerBusinessOverview,
  CashSubmissionToday,
  CashierTillBalance,
} from "./sales";
export type {
  CashExpenseCategory,
  CashierCashSaleRow,
  CashCollectionRow,
  CashMovementKind,
  CashMovementRow,
  TillCollectionStatus,
  CashExpenseRow,
  ManagerDrawerBalance,
  DrawerPerson,
  CashFlowReport,
  PendingOwnerPaymentRow,
  RecordCashExpenseRequest,
  RecordManagerDrawerOpeningRequest,
  BusinessPeriodBounds,
} from "./cash-flow";
export {
  CASH_EXPENSE_CATEGORIES,
  isCashExpenseCategory,
  expenseExceedsDrawer,
  expenseOverDrawerMessage,
  tillWithdrawalKind,
  managerDrawerBalance,
  periodDrawerBalances,
  tillOpeningExceedsDrawer,
  tillOpeningExceedsDrawerMessage,
  businessPeriodBounds,
} from "./cash-flow";
export {
  SALE_STATUSES,
  SALE_PAYMENT_METHODS,
  DEFAULT_SALE_CUSTOMER_NAME,
  maxCashTender,
  saleBillTotals,
  saleBillTotalsFromInclusiveLines,
  saleLineTotal,
} from "./sales";
export type {
  TillNoteDenomination,
  TillStatus,
  TillNoteCounts,
  TillSessionDetail,
  TillListItem,
  OpenTillRequest,
  WithdrawTillRequest,
  ReopenTillRequest,
  CollectTillCashByAmountRequest,
  InjectTillCashRequest,
} from "./till";
export {
  TILL_NOTE_DENOMINATIONS,
  TILL_MAX_EXTRA_CASH,
  TILL_WARNING_EXTRA_CASH,
  TILL_STATUSES,
  TILL_CLOSE_REASON_CASHIER_CLOSED,
  TILL_MAX_CASH_BALANCE_TO_CLOSE,
  TILL_ACTIVE_SESSION_STATUSES,
  computeTillDenominationTotal,
  tillMaxLimit,
  tillWarningThreshold,
  isTillNearLimit,
  tillRemainingHeadroom,
  emptyTillNotes,
  validateTillOpeningBalance,
  validateTillOpeningBalanceAmount,
  validateTillInjectionAmount,
  formatTillName,
  validateTillCanCloseBalance,
  validateTillCanCloseHeldBills,
  validateTillCanCloseOpenCart,
  validateTillCanClose,
  tillSessionBlocksLogout,
  tillLogoutBlockMessage,
  normalizeTillWithdrawalReason,
  appendTillWithdrawalReasonToSummary,
} from "./till";
export type {
  ActivityLogEventType,
  ActivityLogItem,
  ActivityLogListQuery,
  PaginatedActivityLogs,
  CreateActivityLogRequest,
  CrudActivityEntity,
} from "./activity-log";
export {
  ACTIVITY_LOG_EVENT_TYPES,
  ACTIVITY_LOG_EVENT_LABELS,
  CRUD_ACTIVITY_ENTITIES,
} from "./activity-log";
export type { FbrEnvironment, FbrInvoiceStatus, FbrSaleType } from "./fbr";
export {
  HS_CODE_PATTERN,
  HS_CODE_MESSAGE,
  FBR_ENVIRONMENTS,
  FBR_INVOICE_STATUSES,
  FBR_PROVINCES,
  FBR_SANDBOX_POST_URL,
  FBR_PRODUCTION_POST_URL,
  DEFAULT_FBR_SCENARIO_ID,
  FBR_STANDARD_SALE_TYPE,
  FBR_THIRD_SCHEDULE_SALE_TYPE,
  FBR_REDUCED_RATE_SALE_TYPE,
  FBR_SALE_TYPES,
  FBR_SANDBOX_SCENARIOS,
  FBR_FORCED_SCENARIO_SALE_TYPE,
  FBR_SANDBOX_REGISTERED_BUYER_NTN,
  FBR_REDUCED_RATE_SRO_SCHEDULE_NO,
  FBR_REDUCED_RATE_SRO_ITEM_SERIAL_NO,
  FBR_UOM_NUMBERS,
  FBR_SANDBOX_BUYER_NTN,
  FBR_SANDBOX_BUYER_NAME,
  normalizeHsCode,
  hsCodeError,
  asFbrInvoiceStatus,
} from "./fbr";
export {
  MASTER_DATA_IMPORT_FILES,
  MASTER_DATA_07_PRODUCT_SKU_HEADERS,
  PRIOR_MASTER_DATA_07_PRODUCT_SKU_HEADERS,
  PREVIOUS_MASTER_DATA_07_PRODUCT_SKU_HEADERS,
  LEGACY_MASTER_DATA_07_PRODUCT_SKU_HEADERS,
  formatMasterDataHeaderMismatchMessage,
  nextSkuCode,
  roundMoney4,
  formatMoney,
  pieceCostFromPurchase,
  vendorPurchasePriceFromSku,
  sellingPriceFromCostMargin,
  costWithGst,
  sellingPriceFromCostMarginGst,
  marginPercentFromCostSellingGst,
  splitInclusiveGst,
  weightedAvgUnitCost,
  clampDiscountPercent,
  lineTotalAfterDiscount,
  goodsReceiptLineTotal,
  goodsReceiptLineTotalForDisplay,
  netUnitAfterDiscounts,
  goodsReceiptCostCharges,
  goodsReceiptCostCredits,
  goodsReceiptGrandTotal,
  landedUnitByQuantity,
  lineTotalForScan,
  toPurchaseQuantity,
  toDisplayQuantity,
  displayPurchaseUnitCost,
  defaultOrderUnitForScan,
  isBoxUnit,
  purchaseUnitAllowsPackSize,
  MIN_UNITS_PER_BOX_PURCHASE_UNIT,
  unitsPerPurchaseUnitMinimum,
  defaultUnitsPerPurchaseUnit,
  validateUnitsPerPurchaseUnit,
  poAllowsOrderUnitChoice,
  normalizeUnitsPerPurchaseUnit,
  lineTotalForPurchase,
  formatPoOrderQuantity,
  poOrderUnitLabel,
  INVENTORY_MOVEMENT_TYPE_LABELS,
  inventoryMovementTypeLabel,
  inventoryMovementAffectsWarehouseStock,
  isInventoryAdjustmentLocation,
  isInventoryAdjustmentReason,
  formatSkuVariantSizeLabel,
} from "./inventory";
export {
  DEFAULT_INVENTORY_IN_OUT_REPORT_FILTERS,
  matchesInventoryInOutMovement,
  hasInventoryInOutReportActiveFilters,
  applyInventoryInOutReportFilters,
} from "./inventory-in-out-report-filters";
export {
  buildInventoryInOutReportCsv,
  escapeCsvField,
  inventoryInOutReportCsvFilename,
} from "./inventory-in-out-report-csv";
export {
  DEFAULT_INVENTORY_IN_OUT_PERIOD,
  lastDayOfMonth,
  isSingleDayRange,
  resolveInventoryInOutReportRange,
  aggregateInOutByMonth,
  aggregateInOutByYear,
  dailySummaryRows,
} from "./inventory-in-out-report-period";
export type {
  InventoryInOutPeriodMode,
  InventoryInOutPeriodInput,
  InventoryInOutPeriodSummaryRow,
} from "./inventory-in-out-report-period";
export {
  TAX_REPORT_KINDS,
  DEFAULT_TAX_REPORT_PERIOD,
  resolveTaxReportRange,
} from "./tax-report";
export type {
  TaxReportKind,
  TaxReportSummary,
  TaxReportPaidToVendors,
  TaxReportCollectedFromCustomers,
  TaxReportVendorPaidRow,
  TaxReportMonthPaidRow,
  TaxReportPeriodInput,
  TaxReportPeriodMode,
} from "./tax-report";
export { buildTaxReportCsv, taxReportCsvFilename } from "./tax-report-csv";
export {
  applyTaxReportPaidTaxKind,
  applyTaxReportCollectedTaxKind,
} from "./tax-report-filter";
export const VENDOR_CONTACT_TYPES = vendorContactTypesList;
export const VENDOR_LEDGER_ENTRY_TYPES = vendorLedgerEntryTypesList;
export const PAYMENT_TERMS = paymentTermsList;
export const PAYMENT_TERMS_LABELS = paymentTermsLabels;
export const PRODUCT_TYPES = productTypesList;
export const PRODUCT_TYPE_LABELS = productTypeLabels;
export const DEMO_STORE_TENANT_ID = demoStoreTenantId;

export const PERSON_NAME_PATTERN = personNamePattern;
export const USERNAME_PATTERN = usernamePattern;
export const EMAIL_PATTERN = emailPattern;
export const PHONE_11_DIGIT_PATTERN = phone11DigitPattern;
export const PERSON_NAME_MESSAGE = personNameMessage;
export const USERNAME_MESSAGE = usernameMessage;
export const EMAIL_MESSAGE = emailMessage;
export const PHONE_11_DIGIT_MESSAGE = phone11DigitMessage;
export const USERNAME_MIN_LENGTH = usernameMinLength;
export const personNameError = checkPersonNameError;
export const usernameError = checkUsernameError;
export const emailError = checkEmailError;
export const phone11DigitError = checkPhone11DigitError;
export const livePersonNameError = checkLivePersonNameError;
export const liveUsernameError = checkLiveUsernameError;
export const liveEmailError = checkLiveEmailError;
export const livePhone11DigitError = checkLivePhone11DigitError;
export const livePasswordError = checkLivePasswordError;
export const normalizeStoredText = normalizeStoredTextFn;
export const normalizeOptionalStoredText = normalizeOptionalStoredTextFn;

export {
  buildReceivedAtIso,
  businessDateIso,
  businessDayEndUtc,
  businessDayStartUtc,
  formatStoredDateTime,
} from "./datetime";

export type {
  PosPrinterSettings,
  PosPrinterInfo,
  PosCardTerminalSettings,
  PosCardTerminalConnection,
  PosCardTerminalConnectionType,
  PosCardTerminalAmountScale,
  PosCardTerminalPushResult,
  PosSerialPortInfo,
} from "./pos-hardware";
export {
  DEFAULT_POS_PRINTER_SETTINGS,
  DEFAULT_POS_CARD_TERMINAL_SETTINGS,
} from "./pos-hardware";

/** Escape LIKE wildcards so a typed `%` or `_` is searched literally (escape char: backslash). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}
export {
  REPORT_KINDS,
  REPORT_DEFS,
  COST_MISSING,
  reportsForPermissions,
  canViewReport,
  resolveReportPeriod,
  toCsv,
  reportCsvFilename,
} from "./reports";
export type {
  ReportKind,
  ReportGroup,
  ReportDef,
  ReportCell,
  ReportColumn,
  ReportColumnType,
  ReportRow,
  ReportResult,
  ReportQuery,
  ReportPeriodPreset,
} from "./reports";
