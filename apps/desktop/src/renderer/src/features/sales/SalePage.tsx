import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useNotifyError } from "@blackbox/ui/notify";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import type {
  SaleDetail,
  SalePaymentMethod,
  SaleReturnLookupSummary,
  SellUnit,
  SkuSearchResult,
  TillSessionDetail,
  WarehouseListItem,
} from "@blackbox/shared";
import {
  DEFAULT_SALE_CUSTOMER_NAME,
  formatMoney,
  formatSkuVariantSizeLabel,
  isTillNearLimit,
  lineTotalAfterDiscount,
  maxCashTender,
  saleBillTotalsFromInclusiveLines,
  splitInclusiveGst,
  tillRemainingHeadroom,
} from "@blackbox/shared";
import { cn } from "@blackbox/ui/lib/utils";
import {
  FormEnterNav,
} from "@renderer/components/form-enter-nav";
import { ScanBarcodePanel } from "@renderer/components/scan-barcode-panel";
import { Button } from "@blackbox/ui/button";
import {
  Banknote,
  Check,
  CreditCard,
  Gift,
  History,
  Pause,
  Plus,
  ScanBarcode,
  SlidersHorizontal,
  Split,
  Tag,
  Trash2,
  User,
} from "lucide-react";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";
import {
  KEYBOARD_HINT_ENTER,
  KEYBOARD_HINT_SAVE,
  KeyboardHints,
} from "@renderer/components/keyboard-hints";
import { useConfirm } from "@renderer/components/confirm-provider";
import { removeTableLineConfirmOptions } from "@renderer/lib/confirm-remove-line";
import { useSupervisorTotp } from "@renderer/components/supervisor-totp-provider";
import {
  barcodeScanInputProps,
  useBarcodeScanTarget,
} from "@renderer/lib/barcode-scan";
import { usePageKeyboard } from "@renderer/lib/use-page-keyboard";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import {
  requireManagerFocApproval,
  requireManagerRemoveSaleLineApproval,
  requireManagerTillWithdrawApproval,
} from "@renderer/lib/manager-approval";
import { logActivityEvent } from "@renderer/lib/api/activity-logs";
import { salesApi } from "@renderer/lib/api/sales";
import { bumpDataVersion, syncNow, useSyncDataVersion, useSyncStatus } from "@renderer/lib/sync/sync-status";
import {
  isFbrApiUnreachable,
  submitPostedSaleToFbr,
} from "@renderer/lib/sales/submit-fbr";
import { resolveCardTerminalAmount } from "@renderer/features/sales/resolve-card-terminal-amount";
import { useCardTerminalAmountSync } from "@renderer/features/sales/use-card-terminal-amount-sync";
import { commitLocalChange, isDeviceBound } from "@renderer/lib/local-db/local-write";
import { loadSkuByBarcode, loadSale, loadWarehouses, loadPosAvailableForSale, lookupSkuByBarcode, lookupSaleReturn } from "@renderer/lib/local-db/entity-source";
import {
  applyTillCashFromSale,
  applyTillReturnCreditOnSale,
  assertTillCanPayRefund,
  assertTillCanPostSale,
  loadCurrentTill,
} from "@renderer/lib/local-db/till-source";
import { AddSaleItemDialog } from "./AddSaleItemDialog";
import {
  loadLastSaleSummaryFromSale,
  loadLatestLastSaleSummary,
  readLastSaleSummary,
  writeLastSaleSummary,
  type LastSaleSummary,
} from "./last-sale-summary";
import { PostedSaleAutoPrint } from "./posted-sale-print";
import { AdjustSaleQtyDialog } from "./AdjustSaleQtyDialog";
import { PriceCheckDialog } from "./PriceCheckDialog";
import { CollectCashDialog } from "./CollectCashDialog";
import { allocateHoldNumber, allocateSaleNumber } from "@renderer/lib/document-numbers";
import {
  clearCashierOpenSaleState,
  readOpenSaleId,
  writeOpenSaleId,
} from "@renderer/lib/open-sale";
import {
  clearStashedNewSale,
  stashOpenSale,
  takeOpenSaleStash,
} from "@renderer/lib/open-sale-stash";
import { useSession } from "@renderer/lib/session/context";
import { useSalesAccess } from "@renderer/lib/use-sales-access";
import {
  numericInputDisplayValue,
  parseNumericInputChange,
  replaceLeadingZeroOnKeyDown,
  selectZeroNumericOnFocus,
} from "@renderer/lib/select-zero-numeric-on-focus";

type DraftSaleLine = {
  productSkuId: string;
  productName: string;
  variantName: string;
  sizeValue?: string | null;
  sizeUnit?: string | null;
  sku: string;
  barcode: string | null;
  quantity: number;
  quantityAvailable: number;
  sellUnit: SellUnit;
  unitsPerPurchaseUnit: number;
  sellingPrice: number;
  sellingPricePerPurchaseUnit: number | null;
  gstPercent: number;
  hsCode: string | null;
  discountPercent: number;
  focQuantity: number;
  quantityCorrected?: boolean;
  lastScanMultiplier?: number;
};

type DraftPayment = {
  id: string;
  method: SalePaymentMethod;
  amount: number;
  reference: string;
};

type PaymentMode = "cash" | "card" | "split";

/**
 * In-progress new sale, stashed when the cashier navigates to another module
 * mid-bill so their items are not lost. Held in module scope (survives the
 * SalePage unmount within a session) because the app uses a non-data HashRouter
 * where `useBlocker` is unavailable. Restored when returning to a fresh sale.
 */
const NO_WAREHOUSE_ERROR = "No active warehouse configured";
const NOT_ON_BILL_ERROR = "This item is not on the current bill.";

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function lineUnitPrice(line: DraftSaleLine): number {
  if (line.sellingPrice > 0) return line.sellingPrice;
  const perBox = line.sellingPricePerPurchaseUnit;
  const units = line.unitsPerPurchaseUnit > 0 ? line.unitsPerPurchaseUnit : 1;
  if (perBox != null && perBox > 0 && units > 1) {
    return round4(perBox / units);
  }
  return line.sellingPrice;
}

function lineInventoryQty(line: DraftSaleLine): number {
  return round4(line.quantity + line.focQuantity);
}

function lineTotal(line: DraftSaleLine): number {
  return lineTotalAfterDiscount(
    line.quantity,
    lineUnitPrice(line),
    line.discountPercent,
  );
}

function lineGstSplit(line: DraftSaleLine): {
  exGstUnit: number;
  gstAmount: number;
  inclusiveTotal: number;
} {
  const inclusiveTotal = lineTotal(line);
  const { exGst, gstAmount } = splitInclusiveGst(inclusiveTotal, line.gstPercent);
  const exGstUnit =
    line.quantity > 0 ? round4(exGst / line.quantity) : round4(exGst);
  return { exGstUnit, gstAmount, inclusiveTotal };
}

function inferPaymentMode(rows: DraftPayment[]): PaymentMode {
  if (rows.length >= 2) {
    const hasCash = rows.some((row) => row.method === "CASH");
    const hasCard = rows.some((row) => row.method === "CARD");
    if (hasCash && hasCard) return "split";
  }
  if (rows[0]?.method === "CARD") return "card";
  return "cash";
}

function splitPaymentAmounts(
  rows: DraftPayment[],
  amountDue: number,
): { cash: number; card: number; cardReference: string } {
  const cashRow = rows.find((row) => row.method === "CASH");
  const cardRow = rows.find((row) => row.method === "CARD");
  const cash = round4(cashRow?.amount ?? 0);
  const card = round4(Math.max(0, amountDue - cash));
  return {
    cash,
    card,
    cardReference: cardRow?.reference ?? "",
  };
}

function buildSplitPayments(
  amountDue: number,
  cashAmount: number,
  cardReference: string,
  existingIds?: { cashId?: string; cardId?: string },
): DraftPayment[] {
  const cash = round4(Math.min(Math.max(0, cashAmount), amountDue));
  const card = round4(Math.max(0, amountDue - cash));
  return [
    {
      id: existingIds?.cashId ?? crypto.randomUUID(),
      method: "CASH",
      amount: cash,
      reference: "",
    },
    {
      id: existingIds?.cardId ?? crypto.randomUUID(),
      method: "CARD",
      amount: card,
      reference: cardReference,
    },
  ];
}

/**
 * Route element for /sales/new. A just-posted sale (state.printSaleId) gets a fresh SalePage, as
 * navigating away after posting used to; clearing that state afterwards does not remount.
 */
export function NewSaleRoute() {
  const printSaleId = (useLocation().state as { printSaleId?: string } | null)
    ?.printSaleId;
  const key = useRef("new");
  if (printSaleId) key.current = printSaleId;
  return <SalePage key={key.current} />;
}

export function SalePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const printSaleId = (location.state as { printSaleId?: string } | null)
    ?.printSaleId;
  const onPostedSalePrinted = useCallback(
    () => navigate("/sales/new", { replace: true, state: null }),
    [navigate],
  );
  const { draftId: routeDraftId } = useParams();
  const { user, offline } = useSession();
  const sync = useSyncStatus();
  const dataVersion = useSyncDataVersion();
  const { canWrite, canReadTill, canManageTill } = useSalesAccess();
  const confirm = useConfirm();
  const { promptSupervisorTotp } = useSupervisorTotp();
  const requireTotp = requireManagerRemoveSaleLineApproval(user);
  const requireTillWithdrawApproval = requireManagerTillWithdrawApproval(user);
  const requireFocApproval = requireManagerFocApproval(user);

  const [warehouses, setWarehouses] = useState<WarehouseListItem[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [lines, setLines] = useState<DraftSaleLine[]>([]);
  const linesRef = useRef<DraftSaleLine[]>([]);
  linesRef.current = lines;
  const [payments, setPayments] = useState<DraftPayment[]>([]);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("cash");
  const [scanDraft, setScanDraft] = useState("");
  const [itemOpen, setItemOpen] = useState(false);
  const [focItemOpen, setFocItemOpen] = useState(false);
  const [removeScanOpen, setRemoveScanOpen] = useState(false);
  const [adjustScanOpen, setAdjustScanOpen] = useState(false);
  const [adjustQtyOpen, setAdjustQtyOpen] = useState(false);
  const [priceCheckOpen, setPriceCheckOpen] = useState(false);
  const [adjustQtyLine, setAdjustQtyLine] = useState<DraftSaleLine | null>(null);
  const [adjustingQty, setAdjustingQty] = useState(false);
  const [showCustomerField, setShowCustomerField] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const postErrorToast = useRef<string | null>(null);
  useNotifyError(error, postErrorToast);
  const [saving, setSaving] = useState(false);
  const [holding, setHolding] = useState(false);
  const [loadingDraft, setLoadingDraft] = useState(true);
  const [openSaleId, setOpenSaleId] = useState<string | null>(null);
  const [tillSession, setTillSession] = useState<TillSessionDetail | null>(null);
  const [collectDialogOpen, setCollectDialogOpen] = useState(false);
  const [appliedReturn, setAppliedReturn] =
    useState<SaleReturnLookupSummary | null>(null);
  const [lastSaleSummary, setLastSaleSummary] = useState<LastSaleSummary | null>(
    null,
  );
  const [returnEntry, setReturnEntry] = useState("");
  const [returnLookupBusy, setReturnLookupBusy] = useState(false);
  const editingDraftId = routeDraftId ?? null;
  const holdNumberRef = useRef<string | null>(null);
  const holdInFlightRef = useRef(false);
  const openSaleIdRef = useRef<string | null>(null);
  const routeDraftIdRef = useRef<string | undefined>(routeDraftId);
  const openSaleReadyRef = useRef(false);
  const skipOpenSalePersistRef = useRef(false);
  const salePostCompletedRef = useRef(false);
  const prevTillStatusRef = useRef<string | "loading">("loading");
  const openSaleEpochRef = useRef(0);
  const persistOpenSaleRef = useRef<
    (force?: boolean, target?: "auto" | "open") => Promise<void>
  >(async () => undefined);
  const activeDraftId = editingDraftId ?? openSaleId;
  const scanQueueRef = useRef<string[]>([]);
  const scanProcessingRef = useRef(false);
  const paymentsTouchedRef = useRef(false);
  const scanInputRef = useRef<HTMLInputElement>(null);
  const paymentAmountRef = useRef<HTMLInputElement>(null);
  const splitCashAmountRef = useRef<HTMLInputElement>(null);
  const cashPaymentButtonRef = useRef<HTMLButtonElement>(null);
  const cardPaymentButtonRef = useRef<HTMLButtonElement>(null);
  const splitPaymentButtonRef = useRef<HTMLButtonElement>(null);
  const lineRowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const revealLineSkuIdRef = useRef<string | null>(null);
  // Snapshot of the current bill so it can be stashed on unmount (issue: items
  // lost when switching module mid-sale). Kept current on every render.
  const saleStashRef = useRef<{
    userId: string | null;
    customerName: string;
    warehouseId: string;
    lines: DraftSaleLine[];
    payments: DraftPayment[];
    paymentMode: PaymentMode;
    editingDraftId: string | null;
    saving: boolean;
    holding: boolean;
  }>({
    userId: null,
    customerName,
    warehouseId,
    lines,
    payments,
    paymentMode,
    editingDraftId: null,
    saving: false,
    holding: false,
  });

  const nonFbrSale =
    user?.fbrEnabled === true &&
    (user.permissions ?? []).includes("sales.non_fbr");

  const focusScanInput = useCallback(() => {
    requestAnimationFrame(() => {
      scanInputRef.current?.focus();
      scanInputRef.current?.select();
    });
  }, []);

  const focusPaymentModeButton = useCallback((mode: PaymentMode) => {
    requestAnimationFrame(() => {
      const button =
        mode === "cash"
          ? cashPaymentButtonRef.current
          : mode === "card"
            ? cardPaymentButtonRef.current
            : splitPaymentButtonRef.current;
      button?.focus();
    });
  }, []);

  const focusPaymentAmountField = useCallback((mode: PaymentMode) => {
    requestAnimationFrame(() => {
      const input =
        mode === "split"
          ? splitCashAmountRef.current
          : paymentAmountRef.current;
      input?.focus();
      input?.select();
    });
  }, []);

  function resetForNewSale() {
    setLines([]);
    setPayments([]);
    setPaymentMode("cash");
    setCustomerName("");
    paymentsTouchedRef.current = false;
    holdNumberRef.current = null;
    setError(null);
  }

  saleStashRef.current = {
    userId: user?.id ?? null,
    customerName,
    warehouseId,
    lines,
    payments,
    paymentMode,
    editingDraftId,
    saving,
    holding,
  };

  useEffect(() => {
    salePostCompletedRef.current = false;
  }, []);

  useEffect(() => {
    if (!user?.id) {
      setLastSaleSummary(null);
      return;
    }
    const saved = readLastSaleSummary(user.id);
    if (saved) setLastSaleSummary(saved);
    let cancelled = false;
    void (async () => {
      const fromPrint = printSaleId
        ? await loadLastSaleSummaryFromSale(printSaleId)
        : null;
      const next =
        fromPrint ?? saved ?? (await loadLatestLastSaleSummary(user.id));
      if (cancelled || !next) return;
      writeLastSaleSummary(user.id, next);
      setLastSaleSummary(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [printSaleId, user?.id]);

  // Stash an in-progress fresh sale when leaving the page (switching module),
  // then restore it when a new sale is opened again, so items are not lost.
  useEffect(() => {
    return () => {
      if (skipOpenSalePersistRef.current || salePostCompletedRef.current) {
        return;
      }
      const snapshot = saleStashRef.current;
      if (
        snapshot.userId &&
        !snapshot.editingDraftId &&
        !snapshot.saving &&
        !snapshot.holding &&
        snapshot.lines.length > 0
      ) {
        stashOpenSale({
          userId: snapshot.userId,
          customerName: snapshot.customerName,
          warehouseId: snapshot.warehouseId,
          lines: snapshot.lines,
          payments: snapshot.payments,
          paymentMode: snapshot.paymentMode,
        });
      }
    };
  }, []);

  useEffect(() => {
    if (routeDraftId) return;
    const stashed = takeOpenSaleStash(user?.id);
    if (!stashed || (stashed.lines as DraftSaleLine[]).length === 0) {
      return;
    }
    setLines(stashed.lines as DraftSaleLine[]);
    setPayments(stashed.payments as DraftPayment[]);
    setPaymentMode(stashed.paymentMode as PaymentMode);
    setCustomerName(stashed.customerName);
    if (stashed.customerName.trim()) setShowCustomerField(true);
    if (stashed.warehouseId) setWarehouseId(stashed.warehouseId);
  }, [routeDraftId, user?.id]);

  useEffect(() => {
    if (!canWrite) navigate("/", { replace: true });
  }, [canWrite, navigate]);

  useEffect(() => {
    if (!user?.id || canManageTill) {
      setTillSession(null);
      prevTillStatusRef.current = "loading";
      return;
    }
    void loadCurrentTill(user.id)
      .then(setTillSession)
      .catch(() => undefined);
  }, [user?.id, canManageTill, location.pathname, dataVersion]);

  function clearOpenBillBecauseTillClosed(): void {
    if (!user?.id) return;
    openSaleEpochRef.current += 1;
    skipOpenSalePersistRef.current = true;
    resetForNewSale();
    clearStashedNewSale();
    openSaleIdRef.current = null;
    setOpenSaleId(null);
    holdNumberRef.current = null;
    void clearCashierOpenSaleState(user.id)
      .catch(() => undefined)
      .finally(() => {
        skipOpenSalePersistRef.current = false;
      });
  }

  useEffect(() => {
    if (canManageTill || !user?.id || saving || holding || loadingDraft) {
      return;
    }

    const status = tillSession?.status ?? null;
    const prev = prevTillStatusRef.current;
    const hasOpenBill = lines.length > 0 || openSaleIdRef.current !== null;

    if (prev === "loading") {
      prevTillStatusRef.current = status === "OPEN" ? "OPEN" : (status ?? "none");
      if (status !== "OPEN" && hasOpenBill) {
        clearOpenBillBecauseTillClosed();
      }
      return;
    }

    if (status === "OPEN") {
      prevTillStatusRef.current = "OPEN";
      return;
    }

    if (prev === "OPEN") {
      prevTillStatusRef.current = status ?? "none";
      clearOpenBillBecauseTillClosed();
      return;
    }

    if (status !== null) {
      prevTillStatusRef.current = status;
    }
  }, [
    tillSession,
    tillSession?.status,
    canManageTill,
    user?.id,
    saving,
    holding,
    loadingDraft,
    lines.length,
  ]);

  const tillBlocked =
    !canManageTill && !loadingDraft && tillSession?.status !== "OPEN";

  useEffect(() => {
    void loadWarehouses("active")
      .then((rows) => {
        setWarehouses(rows);
        if (rows.length > 0) {
          setWarehouseId((current) => current || rows[0]!.id);
        }
      })
      .catch(() => undefined);
  }, [dataVersion]);

  useEffect(() => {
    if (
      loadingDraft ||
      !warehouseId ||
      itemOpen ||
      focItemOpen ||
      removeScanOpen ||
      adjustScanOpen ||
      adjustQtyOpen ||
      priceCheckOpen
    ) {
      return;
    }
    focusScanInput();
  }, [
    loadingDraft,
    warehouseId,
    itemOpen,
    focItemOpen,
    removeScanOpen,
    adjustScanOpen,
    adjustQtyOpen,
    priceCheckOpen,
    focusScanInput,
  ]);

  useEffect(() => {
    let cancelled = false;
    const previousRoute = routeDraftIdRef.current;
    const leavingOpenSale =
      previousRoute !== routeDraftId &&
      (!previousRoute || previousRoute === openSaleIdRef.current);
    routeDraftIdRef.current = routeDraftId;
    const shouldFlush =
      leavingOpenSale &&
      openSaleReadyRef.current &&
      openSaleIdRef.current != null;
    openSaleReadyRef.current = false;
    setLoadingDraft(true);
    setError(null);

    async function hydrateDraft(detail: SaleDetail) {
      holdNumberRef.current = detail.saleNumber;
      setCustomerName(
        detail.customerName === DEFAULT_SALE_CUSTOMER_NAME
          ? ""
          : detail.customerName,
      );
      setWarehouseId(detail.warehouseId);

      const draftLines: DraftSaleLine[] = await Promise.all(
        detail.items.map(async (item) => {
          let quantityAvailable = item.quantity + (item.focQuantity ?? 0);
          try {
            quantityAvailable = await loadPosAvailableForSale(
              detail.warehouseId,
              item.productSkuId,
              detail.id,
            );
          } catch {
            /* keep line qty as fallback */
          }
          return {
            productSkuId: item.productSkuId,
            productName: item.productName,
            variantName: item.variantName,
            sizeValue: item.sizeValue ?? null,
            sizeUnit: item.sizeUnit ?? null,
            sku: item.sku,
            barcode: item.barcode,
            quantity: item.quantity,
            quantityAvailable,
            sellUnit: item.sellUnit,
            unitsPerPurchaseUnit: 1,
            sellingPrice: item.unitPrice,
            sellingPricePerPurchaseUnit: null,
            gstPercent: item.gstPercent ?? 0,
            hsCode: item.hsCode ?? null,
            discountPercent: item.discountPercent ?? 0,
            focQuantity: item.focQuantity ?? 0,
            quantityCorrected: item.quantityCorrected ?? false,
          };
        }),
      );
      if (cancelled) return;
      setLines(draftLines);

      if (detail.payments.length > 0) {
        const draftPayments = detail.payments.map((row) => ({
          id: row.id,
          method: row.method,
          amount: row.amount,
          reference: row.reference,
        }));
        paymentsTouchedRef.current = true;
        setPaymentMode(inferPaymentMode(draftPayments));
        setPayments(draftPayments);
      } else {
        setPayments([]);
        setPaymentMode("cash");
        paymentsTouchedRef.current = false;
      }
    }

    void (async () => {
      try {
        if (shouldFlush) await persistOpenSaleRef.current(true, "open");
        if (cancelled) return;

        const draftId = routeDraftId ?? (await readOpenSaleId(user?.id));
        if (cancelled) return;
        if (!draftId) return;

        const detail = await loadSale(draftId);
        if (cancelled) return;
        if (detail.status !== "DRAFT") {
          if (!routeDraftId) await writeOpenSaleId(user?.id, null);
          if (routeDraftId && !salePostCompletedRef.current) {
            navigate("/sales/new", { replace: true });
          }
          return;
        }
        if (
          user?.id &&
          detail.postedBy &&
          detail.postedBy !== user.id
        ) {
          if (!routeDraftId) await writeOpenSaleId(user.id, null);
          return;
        }

        const editingHeldBill =
          Boolean(routeDraftId) && routeDraftId !== openSaleIdRef.current;
        if (!editingHeldBill) {
          openSaleIdRef.current = detail.id;
          setOpenSaleId(detail.id);
          await writeOpenSaleId(user?.id, detail.id);
        }
        await hydrateDraft(detail);
      } catch (err: unknown) {
        if (cancelled) return;
        if (routeDraftId) {
          setError(getApiErrorMessage(err, "Held bill not found"));
        } else {
          await writeOpenSaleId(user?.id, null);
        }
      } finally {
        if (!cancelled) {
          openSaleReadyRef.current = true;
          setLoadingDraft(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [routeDraftId, navigate, user?.id]);

  const billTotals = useMemo(
    () =>
      saleBillTotalsFromInclusiveLines(
        lines.map((line) => ({
          lineTotal: lineTotal(line),
          gstPercent: line.gstPercent,
        })),
      ),
    [lines],
  );

  const subtotal = billTotals.subtotal;
  const billTotal = billTotals.total;
  const billGstAmount = billTotals.gstAmount;
  const returnCredit = appliedReturn?.refundTotal ?? 0;
  const amountDue = round4(Math.max(0, billTotal - returnCredit));
  const cashBackFromCredit = round4(Math.max(0, returnCredit - billTotal));
  const isSplitPayment = paymentMode === "split";
  const payment = isSplitPayment ? null : (payments[0] ?? null);
  const splitAmounts = isSplitPayment
    ? splitPaymentAmounts(payments, amountDue)
    : null;
  const tendered = payment ? round4(payment.amount) : 0;
  const isCashPayment = paymentMode === "cash";
  const cashMaxTender = maxCashTender(amountDue > 0 ? amountDue : billTotal);
  const cashChange = isCashPayment
    ? round4(Math.max(0, tendered - amountDue))
    : 0;
  const cashShortfall = isCashPayment
    ? round4(Math.max(0, amountDue - tendered))
    : 0;
  const cardRemaining =
    paymentMode === "card" ? round4(amountDue - tendered) : 0;
  const cashOverMax = isCashPayment && amountDue > 0 && tendered > cashMaxTender;
  const splitCashOverDue =
    isSplitPayment &&
    splitAmounts != null &&
    splitAmounts.cash > amountDue;

  const cardTerminalAmount = useMemo(
    () =>
      resolveCardTerminalAmount(
        paymentMode,
        amountDue,
        payment,
        splitAmounts,
      ),
    [
      paymentMode,
      amountDue,
      payment?.amount,
      splitAmounts?.cash,
      splitAmounts?.card,
    ],
  );
  const cardTerminalStatus = useCardTerminalAmountSync({
    paymentMode,
    cardAmount: cardTerminalAmount,
    linesCount: lines.length,
  });

  function resolvedCashTendered(): number | null {
    if (paymentMode !== "cash" || !payment) return null;
    return tendered;
  }

  useEffect(() => {
    if (lines.length === 0) {
      setPayments([]);
      setPaymentMode("cash");
      paymentsTouchedRef.current = false;
      return;
    }
    if (paymentsTouchedRef.current) return;
    if (!(amountDue > 0)) {
      if (amountDue === 0 && appliedReturn) {
        setPayments([]);
      }
      return;
    }

    if (paymentMode === "split") {
      setPayments((prev) =>
        buildSplitPayments(
          amountDue,
          prev.find((row) => row.method === "CASH")?.amount ?? 0,
          prev.find((row) => row.method === "CARD")?.reference ?? "",
          {
            cashId: prev.find((row) => row.method === "CASH")?.id,
            cardId: prev.find((row) => row.method === "CARD")?.id,
          },
        ),
      );
      return;
    }

    if (paymentMode === "card") {
      setPayments((prev) => [
        {
          id: prev[0]?.id ?? crypto.randomUUID(),
          method: "CARD",
          amount: amountDue,
          reference: prev[0]?.reference ?? "",
        },
      ]);
      return;
    }

    setPayments((prev) => {
      if (prev.length !== 1) {
        return [
          {
            id: prev[0]?.id ?? crypto.randomUUID(),
            method: "CASH",
            amount: amountDue,
            reference: "",
          },
        ];
      }
      if (prev[0]!.method === "CASH" && !prev[0]!.reference.trim()) {
        return [{ ...prev[0]!, amount: amountDue }];
      }
      return prev;
    });
  }, [lines.length, amountDue, appliedReturn, paymentMode]);

  useEffect(() => {
    if (!isSplitPayment || !(amountDue > 0) || !paymentsTouchedRef.current) {
      return;
    }
    setPayments((prev) => {
      const cashRow = prev.find((row) => row.method === "CASH");
      const cardRow = prev.find((row) => row.method === "CARD");
      let cash = round4(cashRow?.amount ?? 0);
      if (cash > amountDue) cash = amountDue;
      const next = buildSplitPayments(
        amountDue,
        cash,
        cardRow?.reference ?? "",
        {
          cashId: cashRow?.id,
          cardId: cardRow?.id,
        },
      );
      const unchanged =
        next.length === prev.length &&
        next.every(
          (row, index) =>
            row.method === prev[index]?.method &&
            row.amount === prev[index]?.amount &&
            row.reference === prev[index]?.reference,
        );
      return unchanged ? prev : next;
    });
  }, [amountDue, isSplitPayment]);

  const canPost = useMemo(() => {
    if (lines.length === 0) return false;
    if (
      !lines.every(
        (line) =>
          (line.quantity > 0 || line.focQuantity > 0) &&
          lineInventoryQty(line) <= line.quantityAvailable,
      )
    ) {
      return false;
    }
    if (amountDue === 0) {
      return appliedReturn != null;
    }
    if (isSplitPayment) {
      if (!splitAmounts) return false;
      return (
        splitAmounts.cash > 0 &&
        splitAmounts.cash <= amountDue &&
        round4(splitAmounts.cash + splitAmounts.card) === amountDue
      );
    }
    if (!payment) return false;
    if (isCashPayment) {
      return tendered >= amountDue && tendered <= cashMaxTender;
    }
    return tendered === amountDue;
  }, [
    lines,
    payment,
    tendered,
    amountDue,
    cashMaxTender,
    appliedReturn,
    isSplitPayment,
    splitAmounts,
    isCashPayment,
  ]);

  const canHold = lines.length > 0 && !loadingDraft;

  function buildDetailFromForm(options: {
    id: string;
    saleNumber: string;
    status: SaleDetail["status"];
    postedAt?: string | null;
  }): SaleDetail {
    const warehouseName =
      warehouses.find((warehouse) => warehouse.id === warehouseId)?.name ?? "";
    const gst = 0;
    const salesTax = 0;
    const now = new Date().toISOString();
    const resolvedCustomerName =
      customerName.trim() || DEFAULT_SALE_CUSTOMER_NAME;
    const resolvedCashierName = user?.fullName?.trim() || "—";
    const items = lines.map((line) => {
      const unitPrice = lineUnitPrice(line);
      return {
        id: crypto.randomUUID(),
        productSkuId: line.productSkuId,
        productName: line.productName,
        variantName: line.variantName,
        sizeValue: line.sizeValue ?? null,
        sizeUnit: line.sizeUnit ?? null,
        sku: line.sku,
        barcode: line.barcode,
        quantity: line.quantity,
        discountPercent: line.discountPercent,
        focQuantity: line.focQuantity,
        unitPrice,
        lineTotal: lineTotal(line),
        gstPercent: line.gstPercent,
        hsCode: line.hsCode,
        sellUnit: line.sellUnit,
        ...(line.quantityCorrected ? { quantityCorrected: true } : {}),
      };
    });
    const paymentRows = postedPaymentRows();

    return {
      id: options.id,
      saleNumber: options.saleNumber,
      warehouseId,
      warehouseName,
      status: options.status,
      subtotal,
      gstRate: gst,
      gstAmount: billGstAmount,
      salesTaxRate: salesTax,
      salesTaxAmount: 0,
      total: billTotal,
      customerName: resolvedCustomerName,
      cashTendered: resolvedCashTendered(),
      notes: "",
      deviceId: null,
      postedBy: user?.id ?? null,
      postedByName:
        resolvedCashierName !== "—" ? resolvedCashierName : null,
      postedAt: options.postedAt ?? null,
      items,
      payments: paymentRows,
      createdAt: now,
      updatedAt: now,
    };
  }

  persistOpenSaleRef.current = async (
    force = false,
    target: "auto" | "open" = "auto",
  ) => {
    const epoch = openSaleEpochRef.current;
    const saveOpenCart =
      target === "open" ||
      !routeDraftId ||
      routeDraftId === openSaleIdRef.current;
    const stillCurrent = () =>
      force ||
      (epoch === openSaleEpochRef.current &&
        !skipOpenSalePersistRef.current &&
        !holdInFlightRef.current &&
        openSaleReadyRef.current);
    if (!stillCurrent() || !warehouseId) return;

    if (!saveOpenCart && routeDraftId) {
      if (lines.length === 0) {
        try {
          await window.blackbox?.localDb?.deleteSaleDraft?.(routeDraftId);
        } catch {
          /* draft cleanup is best-effort */
        }
        return;
      }
      const holdNumber =
        holdNumberRef.current ??
        (await allocateHoldNumber(user?.tenantName ?? ""));
      holdNumberRef.current = holdNumber;
      if (!stillCurrent()) return;
      const heldDetail = buildDetailFromForm({
        id: routeDraftId,
        saleNumber: holdNumber,
        status: "DRAFT",
      });
      await window.blackbox?.localDb?.upsertSaleDraft?.(heldDetail);
      return;
    }

    if (lines.length === 0) {
      const id = openSaleIdRef.current;
      if (!id) return;
      openSaleEpochRef.current += 1;
      const clearEpoch = openSaleEpochRef.current;
      openSaleIdRef.current = null;
      setOpenSaleId(null);
      holdNumberRef.current = null;
      await writeOpenSaleId(user?.id, null);
      if (openSaleEpochRef.current !== clearEpoch) return;
      try {
        await window.blackbox?.localDb?.deleteSaleDraft?.(id);
      } catch {
        /* draft cleanup is best-effort */
      }
      return;
    }

    const id = openSaleIdRef.current ?? crypto.randomUUID();
    openSaleIdRef.current = id;
    if (openSaleId !== id) setOpenSaleId(id);
    if (!holdNumberRef.current) {
      holdNumberRef.current = await allocateHoldNumber(user?.tenantName ?? "");
    }
    if (!stillCurrent()) return;
    const detail = buildDetailFromForm({
      id,
      saleNumber: holdNumberRef.current,
      status: "DRAFT",
    });
    await window.blackbox?.localDb?.upsertSaleDraft?.(detail);
    if (!stillCurrent() || openSaleIdRef.current !== id) return;
    await writeOpenSaleId(user?.id, id);
  };

  useEffect(() => {
    if (lines.length === 0 && !holdInFlightRef.current && !routeDraftId) {
      skipOpenSalePersistRef.current = false;
    }
  }, [lines, routeDraftId]);

  useEffect(() => {
    const skuId = revealLineSkuIdRef.current;
    const activeIds = new Set(lines.map((line) => line.productSkuId));
    for (const id of lineRowRefs.current.keys()) {
      if (!activeIds.has(id)) lineRowRefs.current.delete(id);
    }
    if (!skuId) return;
    revealLineSkuIdRef.current = null;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        lineRowRefs.current.get(skuId)?.scrollIntoView({
          block: "nearest",
          inline: "nearest",
          behavior: "auto",
        });
      });
    });
  }, [lines]);

  useEffect(() => {
    if (loadingDraft || !openSaleReadyRef.current) return;
    const timer = window.setTimeout(() => {
      void persistOpenSaleRef.current();
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    lines,
    payments,
    customerName,
    warehouseId,
    loadingDraft,
    routeDraftId,
    billTotal,
    paymentMode,
  ]);

  useEffect(() => {
    return () => {
      void persistOpenSaleRef.current();
    };
  }, []);

  function postedPaymentRows(): SaleDetail["payments"] {
    if (amountDue <= 0) return [];
    if (isSplitPayment && splitAmounts) {
      const cashRow = payments.find((row) => row.method === "CASH");
      const cardRow = payments.find((row) => row.method === "CARD");
      return [
        {
          id: cashRow?.id ?? crypto.randomUUID(),
          method: "CASH",
          amount: splitAmounts.cash,
          reference: "",
        },
        {
          id: cardRow?.id ?? crypto.randomUUID(),
          method: "CARD",
          amount: splitAmounts.card,
          reference: splitAmounts.cardReference.trim(),
        },
      ];
    }
    if (!payment) return [];
    const postedAmount =
      paymentMode === "cash" ? amountDue : round4(payment.amount);
    return [
      {
        id: payment.id,
        method: payment.method,
        amount: postedAmount,
        reference: payment.reference.trim(),
      },
    ];
  }

  async function lookupReturnVoucher(code: string) {
    const trimmed = code.trim();
    if (!trimmed) return;
    if (lines.length === 0) {
      setError("Add items before applying a return voucher.");
      return;
    }
    setReturnLookupBusy(true);
    setError(null);
    try {
      const summary = await lookupSaleReturn(trimmed);
      setAppliedReturn(summary);
      setReturnEntry("");
      paymentsTouchedRef.current = false;
    } catch (err: unknown) {
      setAppliedReturn(null);
      setError(getApiErrorMessage(err, "Return voucher not found"));
    } finally {
      setReturnLookupBusy(false);
    }
  }

  function upsertScannedLine(row: SkuSearchResult): string | null {
    const available = row.quantityAvailable ?? 0;
    if (available <= 0) {
      return `No POS balance for ${row.sku}`;
    }

    const multiplier = row.scannedQuantityMultiplier ?? 1;
    const unitsPerPurchaseUnit = row.unitsPerPurchaseUnit ?? 1;
    const sellUnit: SellUnit =
      multiplier > 1 && multiplier >= unitsPerPurchaseUnit ? "box" : "pc";

    const prev = linesRef.current;
    const existing = prev.find((line) => line.productSkuId === row.id);
    const nextQty = existing
      ? round4(existing.quantity + multiplier)
      : multiplier;
    const nextFoc = existing?.focQuantity ?? 0;
    if (round4(nextQty + nextFoc) > available) {
      return "This qty is not available";
    }

    const nextLines = existing
      ? prev.map((line) =>
          line.productSkuId === row.id
            ? {
                ...line,
                quantity: nextQty,
                lastScanMultiplier: multiplier,
                sellUnit,
              }
            : line,
        )
      : [
          ...prev,
          {
            productSkuId: row.id,
            productName: row.productName,
            variantName: row.variantName,
            sizeValue: row.sizeValue ?? null,
            sizeUnit: row.sizeUnit ?? null,
            sku: row.sku,
            barcode: row.barcode,
            quantity: multiplier,
            quantityAvailable: available,
            sellUnit,
            unitsPerPurchaseUnit,
            sellingPrice: row.sellingPrice ?? 0,
            sellingPricePerPurchaseUnit: row.sellingPricePerPurchaseUnit ?? null,
            gstPercent: row.gstPercent ?? 0,
            hsCode: row.hsCode ?? null,
            discountPercent: row.saleDiscountPercent ?? 0,
            focQuantity: 0,
            lastScanMultiplier: multiplier,
          },
        ];
    linesRef.current = nextLines;
    revealLineSkuIdRef.current = row.id;
    setLines(nextLines);
    focusScanInput();
    return null;
  }

  function onAddManyFromDialog(rows: SkuSearchResult[]) {
    if (tillBlocked) return;
    if (!warehouseId) {
      setError(NO_WAREHOUSE_ERROR);
      return;
    }
    let lastError: string | null = null;
    for (const row of rows) {
      const err = upsertScannedLine(row);
      if (err) lastError = err;
    }
    if (lastError) {
      setError(lastError);
    } else {
      setError(null);
    }
    setItemOpen(false);
  }

  /**
   * Add a product the customer did not buy as a FOC-only line
   * (qty 0, nothing billed, FOC qty deducted from POS floor stock).
   * If the SKU is already on the bill, bump its FOC by 1 instead.
   */
  function upsertFocLine(row: SkuSearchResult): string | null {
    const available = row.quantityAvailable ?? 0;
    if (available <= 0) {
      return `No POS balance for ${row.sku}`;
    }

    let focError: string | null = null;

    setLines((prev) => {
      const existing = prev.find((line) => line.productSkuId === row.id);
      if (existing) {
        const nextFoc = existing.focQuantity + 1;
        if (round4(existing.quantity + nextFoc) > available) {
          focError = `Cannot exceed POS balance (${available}) for ${row.sku}`;
          return prev;
        }
        return prev.map((line) =>
          line.productSkuId === row.id
            ? { ...line, focQuantity: nextFoc }
            : line,
        );
      }

      return [
        ...prev,
        {
          productSkuId: row.id,
          productName: row.productName,
          variantName: row.variantName,
          sizeValue: row.sizeValue ?? null,
          sizeUnit: row.sizeUnit ?? null,
          sku: row.sku,
          barcode: row.barcode,
          quantity: 0,
          quantityAvailable: available,
          sellUnit: "pc",
          unitsPerPurchaseUnit: row.unitsPerPurchaseUnit ?? 1,
          sellingPrice: row.sellingPrice ?? 0,
          sellingPricePerPurchaseUnit: row.sellingPricePerPurchaseUnit ?? null,
          gstPercent: row.gstPercent ?? 0,
          hsCode: row.hsCode ?? null,
          discountPercent: row.saleDiscountPercent ?? 0,
          focQuantity: 1,
          lastScanMultiplier: 1,
        },
      ];
    });

    return focError;
  }

  function onAddManyFocFromDialog(rows: SkuSearchResult[]) {
    if (tillBlocked) return;
    if (!warehouseId) {
      setError(NO_WAREHOUSE_ERROR);
      return;
    }
    let lastError: string | null = null;
    for (const row of rows) {
      const err = upsertFocLine(row);
      if (err) lastError = err;
    }
    setError(lastError);
    setFocItemOpen(false);
  }

  async function processScanQueue(): Promise<void> {
    if (scanProcessingRef.current) return;
    scanProcessingRef.current = true;
    setScanBusy(true);

    try {
      while (scanQueueRef.current.length > 0) {
        const code = scanQueueRef.current.shift()!;
        if (tillBlocked) continue;
        if (!warehouseId) {
          setError(NO_WAREHOUSE_ERROR);
          continue;
        }
        try {
          const row = await loadSkuByBarcode(code, warehouseId, {
            balance: "pos",
            excludeDraftSaleId: activeDraftId,
          });
          const err = upsertScannedLine(row);
          if (err) setError(err);
        } catch (err: unknown) {
          setError(getApiErrorMessage(err, "SKU not found for barcode"));
        }
      }
    } finally {
      scanProcessingRef.current = false;
      setScanBusy(false);
      setScanDraft("");
      focusScanInput();
    }
  }

  function onBarcodeEnter(scannedCode: string) {
    if (tillBlocked) return;
    setError(null);
    const code = scannedCode.trim();
    if (!warehouseId) {
      setError(NO_WAREHOUSE_ERROR);
      return;
    }
    if (!code) return;

    scanQueueRef.current.push(code);
    void processScanQueue();
  }

  useBarcodeScanTarget({
    kind: "barcode",
    layer: "main",
    enabled:
      !loadingDraft &&
      !tillBlocked &&
      !itemOpen &&
      !focItemOpen &&
      !removeScanOpen &&
      !adjustScanOpen &&
      !adjustQtyOpen &&
      !priceCheckOpen &&
      Boolean(warehouseId),
    inputRef: scanInputRef,
    onScan: setScanDraft,
    onComplete: (code) => {
      setScanDraft("");
      onBarcodeEnter(code);
    },
  });

  function handleScanFieldEnter(): void {
    const code = scanDraft.trim();
    if (!code) return;
    setScanDraft("");
    onBarcodeEnter(code);
  }

  function updateLineFoc(line: DraftSaleLine, raw: string): void {
    const focQuantity = Math.max(
      0,
      Math.floor(parseNumericInputChange(raw)),
    );
    if (line.quantity === 0 && focQuantity < 1) {
      setError(
        `FOC-only line must have at least 1 FOC for ${line.sku}; remove the line instead`,
      );
      return;
    }
    const invQty = round4(line.quantity + focQuantity);
    if (invQty > line.quantityAvailable) {
      setError(
        `Cannot exceed POS balance (${line.quantityAvailable}) for ${line.sku}`,
      );
      return;
    }
    setError(null);
    setLines((prev) =>
      prev.map((row) =>
        row.productSkuId === line.productSkuId ? { ...row, focQuantity } : row,
      ),
    );
  }

  function selectPaymentMode(mode: PaymentMode): void {
    if (!(amountDue > 0) && mode !== "cash") return;
    paymentsTouchedRef.current = true;
    setPaymentMode(mode);
    if (mode === "split") {
      const cardReference =
        payments.find((row) => row.method === "CARD")?.reference ?? "";
      setPayments(
        buildSplitPayments(amountDue, 0, cardReference, {
          cashId: payments.find((row) => row.method === "CASH")?.id,
          cardId: payments.find((row) => row.method === "CARD")?.id,
        }),
      );
      focusPaymentModeButton(mode);
      return;
    }
    if (mode === "card") {
      setPayments([
        {
          id: payments[0]?.id ?? crypto.randomUUID(),
          method: "CARD",
          amount: amountDue,
          reference: payments[0]?.reference ?? "",
        },
      ]);
      focusPaymentModeButton(mode);
      return;
    }
    setPayments([
      {
        id: payments[0]?.id ?? crypto.randomUUID(),
        method: "CASH",
        amount: amountDue,
        reference: "",
      },
    ]);
    focusPaymentModeButton(mode);
  }

  function onPaymentModeButtonKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    mode: PaymentMode,
  ): void {
    if (event.key !== "Tab" || event.shiftKey) return;
    event.preventDefault();
    focusPaymentAmountField(mode);
  }

  function onPaymentAmountKeyDown(
    event: ReactKeyboardEvent<HTMLInputElement>,
  ): void {
    replaceLeadingZeroOnKeyDown(event);
    if (onPaymentEnterOrEscape(event)) return;
    if (event.key !== "Tab" || !event.shiftKey) return;
    event.preventDefault();
    focusPaymentModeButton(paymentMode);
  }

  /** Enter posts (same as F10), Esc goes back to scanning. */
  function onPaymentEnterOrEscape(
    event: ReactKeyboardEvent<HTMLInputElement>,
  ): boolean {
    if (event.key === "Enter") {
      event.preventDefault();
      if (!saving && canPost) void onConfirm();
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      focusScanInput();
      return true;
    }
    return false;
  }

  function onSplitCashAmountKeyDown(
    event: ReactKeyboardEvent<HTMLInputElement>,
  ): void {
    if (onPaymentEnterOrEscape(event)) return;
    if (event.key !== "Tab" || !event.shiftKey) return;
    event.preventDefault();
    focusPaymentModeButton("split");
  }

  function updateSplitCashAmount(raw: string): void {
    const cash = round4(Math.max(0, parseNumericInputChange(raw)));
    paymentsTouchedRef.current = true;
    const cardReference =
      payments.find((row) => row.method === "CARD")?.reference ?? "";
    const card = round4(Math.max(0, amountDue - cash));
    setPayments([
      {
        id:
          payments.find((row) => row.method === "CASH")?.id ??
          crypto.randomUUID(),
        method: "CASH",
        amount: cash,
        reference: "",
      },
      {
        id:
          payments.find((row) => row.method === "CARD")?.id ??
          crypto.randomUUID(),
        method: "CARD",
        amount: card,
        reference: cardReference,
      },
    ]);
  }

  function updateSplitCardReference(reference: string): void {
    paymentsTouchedRef.current = true;
    setPayments((prev) =>
      prev.map((row) =>
        row.method === "CARD" ? { ...row, reference } : row,
      ),
    );
  }

  function findLineByBarcodeOnBill(code: string): DraftSaleLine | null {
    const trimmed = code.trim().toLowerCase();
    if (!trimmed) return null;
    return (
      lines.find((line) => line.barcode?.trim().toLowerCase() === trimmed) ??
      null
    );
  }

  async function resolveLineForRemoveScan(
    code: string,
  ): Promise<DraftSaleLine | null> {
    const direct = findLineByBarcodeOnBill(code);
    if (direct) return direct;

    const lookup = await lookupSkuByBarcode(code);
    if (!lookup) return null;
    return lines.find((line) => line.productSkuId === lookup.id) ?? null;
  }

  async function onRemoveBarcodeEnter(scannedCode: string) {
    setError(null);
    const code = scannedCode.trim();
    if (!code) return;

    const line = await resolveLineForRemoveScan(code);
    if (!line) {
      setError(NOT_ON_BILL_ERROR);
      return;
    }
    const removed = await removeBillLine(line, { confirm: true });
    if (removed) {
      setRemoveScanOpen(false);
      focusScanInput();
    }
  }

  async function removeBillLine(
    line: DraftSaleLine,
    options: { confirm: boolean },
  ): Promise<boolean> {
    let supervisorUserId: string | null = null;
    let supervisorDisplayName: string | null = null;
    if (requireTotp) {
      const totp = await promptSupervisorTotp();
      if (!totp.approved) return false;
      supervisorUserId = totp.supervisorUserId;
      supervisorDisplayName = totp.supervisorDisplayName;
    }
    if (options.confirm) {
      const ok = await confirm(removeTableLineConfirmOptions(line.sku));
      if (!ok) return false;
    }
    setLines((prev) =>
      prev.filter((row) => row.productSkuId !== line.productSkuId),
    );
    if (user?.id) {
      const actorName = user.fullName?.trim() || user.username;
      await logActivityEvent(
        {
          eventType: "sale.line_removed",
          actorUserId: user.id,
          supervisorUserId,
          summary: `Removed ${line.sku} from bill`,
          metadata: {
            sku: line.sku,
            productName: line.productName,
            variantName: line.variantName,
          },
        },
        {
          actorName,
          supervisorName: supervisorDisplayName,
        },
      );
    }
    setError(null);
    return true;
  }

  function openAdjustQtyDialog(line: DraftSaleLine): void {
    if (line.quantity === 0) {
      setError("FOC-only line has no billed quantity to adjust");
      return;
    }
    setAdjustQtyLine(line);
    setAdjustQtyOpen(true);
    setError(null);
  }

  async function onAdjustBarcodeEnter(scannedCode: string) {
    setError(null);
    const code = scannedCode.trim();
    if (!code) return;
    if (lines.length === 0) {
      setError("Add items before adjusting quantities.");
      return;
    }

    const line = await resolveLineForRemoveScan(code);
    if (!line) {
      setError(NOT_ON_BILL_ERROR);
      return;
    }
    setAdjustScanOpen(false);
    openAdjustQtyDialog(line);
  }

  async function adjustBillLineQuantity(
    line: DraftSaleLine,
    newQuantity: number,
  ): Promise<boolean> {
    if (newQuantity >= line.quantity || newQuantity <= 0) {
      setError("New quantity must be less than current and greater than zero");
      return false;
    }
    if (round4(newQuantity + line.focQuantity) > line.quantityAvailable) {
      setError(
        `Cannot exceed POS balance (${line.quantityAvailable}) for ${line.sku}`,
      );
      return false;
    }

    let supervisorUserId: string | null = null;
    let supervisorDisplayName: string | null = null;
    if (requireTotp) {
      const totp = await promptSupervisorTotp();
      if (!totp.approved) return false;
      supervisorUserId = totp.supervisorUserId;
      supervisorDisplayName = totp.supervisorDisplayName;
    }

    const oldQuantity = line.quantity;
    setLines((prev) =>
      prev.map((row) =>
        row.productSkuId === line.productSkuId
          ? {
              ...row,
              quantity: round4(newQuantity),
              quantityCorrected: true,
            }
          : row,
      ),
    );

    if (user?.id) {
      const actorName = user.fullName?.trim() || user.username;
      await logActivityEvent(
        {
          eventType: "sale.line_qty_adjusted",
          actorUserId: user.id,
          supervisorUserId,
          summary: `Adjusted ${line.sku} qty ${oldQuantity} → ${newQuantity}`,
          metadata: {
            sku: line.sku,
            productName: line.productName,
            variantName: line.variantName,
            oldQuantity,
            newQuantity,
          },
        },
        {
          actorName,
          supervisorName: supervisorDisplayName,
        },
      );
    }

    setError(null);
    return true;
  }

  async function onHoldBill() {
    if (!warehouseId || lines.length === 0) return;
    if (holdInFlightRef.current) return;
    holdInFlightRef.current = true;
    const parkingOpenSale =
      !editingDraftId || editingDraftId === openSaleIdRef.current;
    openSaleEpochRef.current += 1;
    skipOpenSalePersistRef.current = true;
    setError(null);
    setHolding(true);
    try {
      const draftId = editingDraftId ?? openSaleIdRef.current ?? crypto.randomUUID();
      const holdNumber =
        holdNumberRef.current ??
        (await allocateHoldNumber(user?.tenantName ?? ""));
      const detail = buildDetailFromForm({
        id: draftId,
        saleNumber: holdNumber,
        status: "DRAFT",
      });
      await window.blackbox?.localDb?.upsertSaleDraft?.(detail);
      if (parkingOpenSale) {
        openSaleIdRef.current = null;
        setOpenSaleId(null);
        holdNumberRef.current = null;
        await writeOpenSaleId(user?.id, null);
      }
      bumpDataVersion();
      resetForNewSale();
      navigate("/sales/new", { replace: true });
      setHolding(false);
      holdInFlightRef.current = false;
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to hold bill"));
      skipOpenSalePersistRef.current = false;
      setHolding(false);
      holdInFlightRef.current = false;
    }
  }

  const tillNearLimit =
    tillSession != null &&
    !canManageTill &&
    !tillBlocked &&
    isTillNearLimit(tillSession);

  const cashierCanWithdrawCash =
    !canManageTill &&
    tillSession != null &&
    (tillSession.status === "OPEN" || tillSession.status === "CLOSED_LIMIT");

  const tillLimitWithdrawHint =
    requireTillWithdrawApproval
      ? "Use Withdraw cash — a manager must authorize with an authentication code first."
      : "Use Withdraw cash to remove enough cash; the till reopens for sales when below the limit.";

  function setPostError(message: string | null) {
    postErrorToast.current = message;
    setError(message);
  }

  async function onConfirm() {
    setError(null);
    if (!warehouseId) {
      setPostError(NO_WAREHOUSE_ERROR);
      return;
    }
    if (!canPost) {
      setPostError(
        amountDue === 0 && appliedReturn
          ? "Return credit covers the bill — confirm to pay cash back from till"
          : isSplitPayment
            ? "Enter a cash amount greater than zero and not more than the amount due"
            : isCashPayment
              ? "Enter cash tender at least equal to the amount due (within max limit)"
              : "Payment amount must match the amount due",
      );
      return;
    }
    if (tillBlocked) {
      setPostError(
        tillSession?.status === "CLOSED_LIMIT"
          ? `Till cash limit reached. ${tillLimitWithdrawHint}`
          : tillSession?.status === "PENDING_APPROVAL"
            ? "Till is pending manager approval."
            : "Open your till before posting sales.",
      );
      return;
    }

    const cashPaymentTotal = postedPaymentRows()
      .filter((row) => row.method === "CASH")
      .reduce((sum, row) => sum + row.amount, 0);

    if (user?.id) {
      try {
        await assertTillCanPostSale({
          userId: user.id,
          skipForManager: canManageTill,
          cashPaymentTotal,
        });
        if (cashBackFromCredit > 0) {
          await assertTillCanPayRefund({
            userId: user.id,
            skipForManager: canManageTill,
            refundAmount: cashBackFromCredit,
          });
        }
      } catch (err: unknown) {
        setPostError(getApiErrorMessage(err, "Till is not ready for this sale"));
        return;
      }
    }

    const focLines = lines.filter((line) => line.focQuantity > 0);
    let focSupervisorUserId: string | null = null;
    let focSupervisorDisplayName: string | null = null;
    if (focLines.length > 0 && requireFocApproval) {
      const totp = await promptSupervisorTotp();
      if (!totp.approved) return;
      focSupervisorUserId = totp.supervisorUserId;
      focSupervisorDisplayName = totp.supervisorDisplayName;
    }

    setSaving(true);
    openSaleEpochRef.current += 1;
    skipOpenSalePersistRef.current = true;
    const openIdAtPost = openSaleIdRef.current;
    try {
      const resolvedCustomerName =
        customerName.trim() || DEFAULT_SALE_CUSTOMER_NAME;
      const resolvedCashierName = user?.fullName?.trim() || "—";

      if (await isDeviceBound()) {
        const localId = editingDraftId ?? openSaleIdRef.current ?? crypto.randomUUID();
        const now = new Date().toISOString();
        const saleNumber = await allocateSaleNumber(user?.tenantName ?? "");
        const items = lines.map((line) => {
          const unitPrice = lineUnitPrice(line);
          return {
            id: crypto.randomUUID(),
            productSkuId: line.productSkuId,
            productName: line.productName,
            variantName: line.variantName,
            sizeValue: line.sizeValue ?? null,
            sizeUnit: line.sizeUnit ?? null,
            sku: line.sku,
            barcode: line.barcode,
            quantity: line.quantity,
            discountPercent: line.discountPercent,
            focQuantity: line.focQuantity,
            unitPrice,
            lineTotal: lineTotal(line),
            gstPercent: line.gstPercent,
            hsCode: line.hsCode,
            sellUnit: line.sellUnit,
          };
        });
        const paymentRows = postedPaymentRows();
        const warehouseName =
          warehouses.find((warehouse) => warehouse.id === warehouseId)?.name ??
          "";
        const detail: SaleDetail = {
          id: localId,
          saleNumber,
          warehouseId,
          warehouseName,
          status: "POSTED",
          subtotal,
          gstRate: 0,
          gstAmount: billGstAmount,
          salesTaxRate: 0,
          salesTaxAmount: 0,
          total: billTotal,
          customerName: resolvedCustomerName,
          cashTendered: resolvedCashTendered(),
          notes: "",
          deviceId: null,
          postedBy: user?.id ?? null,
          postedByName: resolvedCashierName === "—" ? null : resolvedCashierName,
          postedAt: now,
          items,
          payments: paymentRows,
          createdAt: now,
          updatedAt: now,
          ...(user?.fbrEnabled
            ? {
                fbrStatus: nonFbrSale
                  ? ("excluded" as const)
                  : ("pending" as const),
              }
            : {}),
        };

        await commitLocalChange({
          entityType: "sale",
          entityId: localId,
          operation: "UPSERT",
          payload: detail as unknown as Record<string, unknown>,
        });

        for (const item of items) {
          const invQty = round4(item.quantity + item.focQuantity);
          const movementId = crypto.randomUUID();
          await commitLocalChange({
            entityType: "inventory_movement",
            entityId: movementId,
            operation: "EVENT",
            payload: {
              id: movementId,
              productSkuId: item.productSkuId,
              sku: item.sku,
              variantName: item.variantName,
              warehouseId,
              warehouseName,
              movementType: "SALE",
              quantity: invQty,
              delta: -invQty,
              referenceType: "sale",
              referenceId: localId,
              reason: `Sale ${saleNumber}`,
              createdAt: now,
            },
          });
        }

        if (user?.id) {
          if (focLines.length > 0 && focSupervisorUserId) {
            await logActivityEvent(
              {
                eventType: "sale.foc_posted",
                actorUserId: user.id,
                supervisorUserId: focSupervisorUserId,
                summary: `${focSupervisorDisplayName ?? "Manager"} approved FOC sale ${saleNumber}`,
                metadata: {
                  saleNumber,
                  saleId: localId,
                  focLineCount: focLines.length,
                },
              },
              {
                actorName: user.fullName?.trim() || user.username,
                supervisorName: focSupervisorDisplayName,
              },
            );
          }
          if (appliedReturn) {
            await applyTillReturnCreditOnSale({
              userId: user.id,
              skipForManager: canManageTill,
              cashPaymentTotal,
              cashBackFromCredit,
            });
            const completedReturn =
              await window.blackbox!.localDb!.completeSaleReturnWithSale!({
                returnId: appliedReturn.id,
                saleId: localId,
                userId: user.id,
                userName: resolvedCashierName,
              });
            await commitLocalChange({
              entityType: "sale_return",
              entityId: completedReturn.id,
              operation: "UPSERT",
              payload: completedReturn as unknown as Record<string, unknown>,
            });
            await logActivityEvent(
              {
                eventType: "sale.return_refunded",
                actorUserId: user.id,
                summary: `${resolvedCashierName} refunded return ${completedReturn.returnNumber} — Rs ${formatMoney(completedReturn.refundTotal)} cash`,
                metadata: {
                  returnNumber: completedReturn.returnNumber,
                  returnId: completedReturn.id,
                  refundTotal: completedReturn.refundTotal,
                  issuedByName: appliedReturn.issuedByName,
                  appliedToSaleId: localId,
                  completionMode: "SALE_OFFSET",
                },
              },
              { actorName: resolvedCashierName },
            );
          } else {
            await applyTillCashFromSale({
              userId: user.id,
              skipForManager: canManageTill,
              cashPaymentTotal,
            });
          }
          const refreshed = await loadCurrentTill(user.id);
          setTillSession(refreshed);
          if (refreshed?.status === "CLOSED_LIMIT") {
            await logActivityEvent(
              {
                eventType: "till.limit_reached",
                actorUserId: user.id,
                subjectUserId: user.id,
                summary: "Till cash limit reached",
                metadata: {
                  tillSessionId: refreshed.id,
                  currentCashBalance: refreshed.currentCashBalance,
                  maxCashLimit: refreshed.maxCashLimit,
                },
              },
              {
                actorName: user.fullName?.trim() || user.username,
                subjectName: user.fullName?.trim() || user.username,
              },
            );
          }
        }
        if (editingDraftId && editingDraftId !== localId) {
          try {
            await window.blackbox?.localDb?.deleteSaleDraft?.(editingDraftId);
          } catch {
            /* draft cleanup is best-effort */
          }
        }
        const keepOtherCart =
          Boolean(editingDraftId) && editingDraftId !== openIdAtPost;
        if (!keepOtherCart) {
          openSaleIdRef.current = null;
          setOpenSaleId(null);
          await writeOpenSaleId(user?.id, null);
          if (openIdAtPost && openIdAtPost !== localId) {
            try {
              await window.blackbox?.localDb?.deleteSaleDraft?.(openIdAtPost);
            } catch {
              /* draft cleanup is best-effort */
            }
          }
        }
        const withFbr =
          user?.fbrEnabled &&
          !nonFbrSale &&
          !isFbrApiUnreachable(offline)
            ? await submitPostedSaleToFbr(detail)
            : detail;
        if (user?.id) {
          await logActivityEvent(
            {
              eventType: "sale.posted",
              actorUserId: user.id,
              summary: `Posted sale ${withFbr.saleNumber} for Rs ${formatMoney(withFbr.total)}`,
              metadata: {
                saleId: withFbr.id,
                saleNumber: withFbr.saleNumber,
                total: withFbr.total,
              },
            },
            { actorName: user.fullName?.trim() || user.username },
          );
        }
        clearStashedNewSale();
        salePostCompletedRef.current = true;
        if (user?.id) {
          writeLastSaleSummary(user.id, {
            saleId: withFbr.id,
            saleNumber: withFbr.saleNumber,
            billAmount: billTotal,
            cashPaid: isCashPayment
              ? tendered
              : isSplitPayment
                ? (splitAmounts?.cash ?? 0)
                : 0,
            cashBack: round4(cashChange + cashBackFromCredit),
          });
        }
        resetForNewSale();
        navigate("/sales/new", { replace: true, state: { printSaleId: withFbr.id } });
        void syncNow();
        return;
      }

      const detail = await salesApi.create({
        warehouseId,
        customerName: resolvedCustomerName,
        cashTendered: resolvedCashTendered() ?? undefined,
        supervisorUserId: focSupervisorUserId ?? undefined,
        pendingReturnId: appliedReturn?.id,
        items: lines.map((line) => ({
          productSkuId: line.productSkuId,
          quantity: line.quantity,
          discountPercent: line.discountPercent,
          focQuantity: line.focQuantity,
          unitPrice: lineUnitPrice(line),
          lineTotal: lineTotal(line),
          gstPercent: line.gstPercent,
          hsCode: line.hsCode,
          sellUnit: line.sellUnit,
          barcode: line.barcode,
        })),
        payments: postedPaymentRows().map((row) => ({
          method: row.method,
          amount: row.amount,
          reference: row.reference || undefined,
        })),
      });

      if (focLines.length > 0 && focSupervisorUserId && user?.id) {
        await logActivityEvent(
          {
            eventType: "sale.foc_posted",
            actorUserId: user.id,
            supervisorUserId: focSupervisorUserId,
            summary: `${focSupervisorDisplayName ?? "Manager"} approved FOC sale ${detail.saleNumber}`,
            metadata: {
              saleNumber: detail.saleNumber,
              saleId: detail.id,
              focLineCount: focLines.length,
            },
          },
          {
            actorName: user.fullName?.trim() || user.username,
            supervisorName: focSupervisorDisplayName,
          },
        );
      }

      if (editingDraftId) {
        try {
          await window.blackbox?.localDb?.deleteSaleDraft?.(editingDraftId);
        } catch {
          /* draft cleanup is best-effort */
        }
      }
      const keepOtherCart =
        Boolean(editingDraftId) && editingDraftId !== openIdAtPost;
      if (!keepOtherCart) {
        openSaleIdRef.current = null;
        setOpenSaleId(null);
        await writeOpenSaleId(user?.id, null);
        if (openIdAtPost && openIdAtPost !== editingDraftId) {
          try {
            await window.blackbox?.localDb?.deleteSaleDraft?.(openIdAtPost);
          } catch {
            /* draft cleanup is best-effort */
          }
        }
      }

      const withFbr =
        user?.fbrEnabled && !nonFbrSale
          ? await submitPostedSaleToFbr(detail)
          : detail;
      bumpDataVersion();
      clearStashedNewSale();
      salePostCompletedRef.current = true;
      if (user?.id) {
        writeLastSaleSummary(user.id, {
          saleId: withFbr.id,
          saleNumber: withFbr.saleNumber,
          billAmount: billTotal,
          cashPaid: isCashPayment
            ? tendered
            : isSplitPayment
              ? (splitAmounts?.cash ?? 0)
              : 0,
          cashBack: round4(cashChange + cashBackFromCredit),
        });
      }
      resetForNewSale();
      navigate("/sales/new", { replace: true, state: { printSaleId: withFbr.id } });
      void syncNow();
    } catch (err: unknown) {
      skipOpenSalePersistRef.current = false;
      salePostCompletedRef.current = false;
      setPostError(getApiErrorMessage(err, "Failed to post sale"));
    } finally {
      setSaving(false);
    }
  }

  usePageKeyboard({
    enabled: !loadingDraft,
    onSave: () => {
      if (!saving && canPost) void onConfirm();
    },
  });

  useEffect(() => {
    if (loadingDraft) return;

    function onKeyDown(event: KeyboardEvent): void {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "b"
      ) {
        event.preventDefault();
        focusScanInput();
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if (event.key === "F1") {
        event.preventDefault();
        if (
          !tillBlocked &&
          warehouseId &&
          !itemOpen &&
          !focItemOpen &&
          !scanBusy
        ) {
          setItemOpen(true);
        }
        return;
      }
      if (event.key === "F2") {
        event.preventDefault();
        if (
          !tillBlocked &&
          warehouseId &&
          !itemOpen &&
          !focItemOpen &&
          !scanBusy
        ) {
          setFocItemOpen(true);
        }
        return;
      }
      if (event.key === "F3") {
        event.preventDefault();
        if (lines.length > 0) setRemoveScanOpen(true);
        return;
      }
      if (event.key === "F4") {
        event.preventDefault();
        if (lines.length > 0) setAdjustScanOpen(true);
        return;
      }
      if (event.key === "F5") {
        event.preventDefault();
        if (canHold && !holding) void onHoldBill();
        return;
      }
      if (event.key === "F6") {
        event.preventDefault();
        navigate("/sales/held");
        return;
      }
      if (event.key === "F11") {
        event.preventDefault();
        if (warehouseId) setPriceCheckOpen(true);
        return;
      }
      if (event.key === "F7") {
        event.preventDefault();
        if (amountDue > 0) selectPaymentMode("cash");
        return;
      }
      if (event.key === "F8") {
        event.preventDefault();
        if (amountDue > 0) selectPaymentMode("card");
        return;
      }
      if (event.key === "F9") {
        event.preventDefault();
        if (amountDue > 0) selectPaymentMode("split");
      }
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    loadingDraft,
    canHold,
    holding,
    navigate,
    lines.length,
    amountDue,
    warehouseId,
    itemOpen,
    focItemOpen,
    scanBusy,
    tillBlocked,
  ]);

  if (loadingDraft) {
    return <p className="text-muted-foreground text-sm">Loading held bill…</p>;
  }

  const tillStatusLabel =
    canManageTill || !tillSession
      ? null
      : tillSession.status === "OPEN"
        ? "Till open"
        : tillSession.status === "PENDING_APPROVAL"
          ? "Till pending"
          : tillSession.status === "CLOSED_LIMIT"
            ? "Till limit"
            : "Till closed";

  const syncLabel = sync.syncing
    ? "Syncing…"
    : sync.lastError
      ? "Sync issue"
      : offline
        ? "Offline"
        : "Online";

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto lg:overflow-hidden">
      {printSaleId ? (
        <PostedSaleAutoPrint saleId={printSaleId} onDone={onPostedSalePrinted} />
      ) : null}
      <div className="border-border bg-muted/30 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2 text-sm">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold">
            {user?.tenantName?.trim() || "Store"}
          </span>
          <span className="text-muted-foreground">·</span>
          <span>{user?.fullName?.trim() || user?.username || "Cashier"}</span>
          {tillStatusLabel ? (
            <>
              <span className="text-muted-foreground">·</span>
              <span
                className={cn(
                  tillBlocked && "text-destructive font-medium",
                  tillNearLimit && !tillBlocked && "text-amber-700 dark:text-amber-300",
                )}
              >
                {tillStatusLabel}
              </span>
            </>
          ) : null}
          <span className="text-muted-foreground">·</span>
          <span
            className={cn(
              sync.lastError && "text-destructive",
              offline && !sync.lastError && "text-amber-700 dark:text-amber-300",
            )}
          >
            {syncLabel}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editingDraftId ? (
            <span className="text-muted-foreground text-xs">
              {holdNumberRef.current ?? "Held bill"}
            </span>
          ) : null}
          {cashierCanWithdrawCash ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setCollectDialogOpen(true)}
            >
              Withdraw cash
            </Button>
          ) : null}
          {canReadTill && !canManageTill ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => navigate("/sales/till")}
            >
              My till
            </Button>
          ) : null}
        </div>
      </div>

      {lastSaleSummary ? (
       <div className="border-border bg-muted/20 flex flex-wrap items-center justify-between gap-4 rounded-lg border px-4 py-2 text-sm">
  <div className="min-w-0">
    <p className="text-muted-foreground text-xs uppercase tracking-wide">
      Last Bill
    </p>
    <p className="font-medium tabular-nums">
      {lastSaleSummary.saleNumber}
    </p>
  </div>

  <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-2">
    <div>
      <p className="text-muted-foreground text-xs uppercase tracking-wide">
        Total Bill
      </p>
      <p className="font-semibold tabular-nums">
        {formatMoney(lastSaleSummary.billAmount)}
      </p>
    </div>

    <div>
      <p className="text-muted-foreground text-xs uppercase tracking-wide">
        Cash Paid
      </p>
      <p className="font-medium tabular-nums">
        {formatMoney(lastSaleSummary.cashPaid)}
      </p>
    </div>

    <div>
      <p className="text-muted-foreground text-xs uppercase tracking-wide">
        Cash Back
      </p>
      <p
        className={cn(
          "font-semibold tabular-nums",
          lastSaleSummary.cashBack > 0 &&
            "text-green-700 dark:text-green-400",
        )}
      >
        {formatMoney(lastSaleSummary.cashBack)}
      </p>
    </div>
  </div>
</div>
      ) : null}

      {error ? (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : null}

      {tillBlocked ? (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
        >
          {tillSession?.status === "CLOSED_LIMIT"
            ? `Till cash limit reached — sales are paused. ${tillLimitWithdrawHint}`
            : tillSession?.status === "PENDING_APPROVAL"
              ? "Till is pending manager approval."
              : "Open your till before adding items."}{" "}
          {tillSession?.status === "CLOSED_LIMIT" ? (
            <Button
              type="button"
              variant="link"
              className="text-destructive h-auto p-0"
              onClick={() => setCollectDialogOpen(true)}
            >
              Withdraw cash
            </Button>
          ) : (
            <Button
              type="button"
              variant="link"
              className="text-destructive h-auto p-0"
              onClick={() => navigate("/sales/till")}
            >
              Go to My till
            </Button>
          )}
        </div>
      ) : null}

      {tillNearLimit ? (
        <div
          role="status"
          className="border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-100 rounded-lg border px-4 py-3 text-sm"
        >
          Till is near the cash limit — Rs{" "}
          {formatMoney(tillRemainingHeadroom(tillSession!))} headroom left.
          You can still complete this sale even if cash exceeds the limit; the
          till will close afterward and a manager must collect cash before more
          sales.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)]">
        <div className="flex min-h-0 min-w-0 flex-col gap-3">
          <div className="space-y-2">
            <Label htmlFor="saleScanInput" className="sr-only">
              Scan barcode
            </Label>
            <div className="relative">
            <ScanBarcode
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2"
              aria-hidden
            />
            <Input
              ref={scanInputRef}
              id="saleScanInput"
              {...barcodeScanInputProps()}
              autoComplete="off"
              // readOnly (not disabled) while looking up: a disabled field drops focus after each scan.
              disabled={!warehouseId || tillBlocked}
              readOnly={scanBusy}
              placeholder={
                tillBlocked
                  ? "Open your till first"
                  : scanBusy
                    ? "Looking up barcode…"
                    : "Scan barcode or search product…"
              }
              value={scanDraft}
              onChange={(event) => setScanDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                event.stopPropagation();
                // Old-POS flow: Enter on an empty field moves on to payment.
                if (!scanDraft.trim() && !scanBusy && lines.length > 0 && amountDue > 0) {
                  focusPaymentAmountField(paymentMode);
                  return;
                }
                handleScanFieldEnter();
              }}
              className="h-11 pl-10 text-base"
            />
            </div>
            <p className="text-muted-foreground text-xs">
              Scan the barcode. Post sale when the total looks right.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              className="bg-blue-600 text-white hover:bg-blue-700 disabled:bg-zinc-200 disabled:text-zinc-500 disabled:opacity-100"
              disabled={!warehouseId || itemOpen || scanBusy || tillBlocked}
              onClick={() => setItemOpen(true)}
            >
              <Plus />
              Add item (F1)
            </Button>
            <Button
              type="button"
              className="bg-purple-600 text-white hover:bg-purple-700 disabled:bg-zinc-200 disabled:text-zinc-500 disabled:opacity-100"
              disabled={
                !warehouseId || itemOpen || focItemOpen || scanBusy || tillBlocked
              }
              onClick={() => setFocItemOpen(true)}
            >
              <Gift />
              Add FOC (F2)
            </Button>
            <Button
              type="button"
              className="bg-red-600 text-white hover:bg-red-700 disabled:bg-zinc-200 disabled:text-zinc-500 disabled:opacity-100"
              disabled={lines.length === 0}
              onClick={() => setRemoveScanOpen(true)}
            >
              <Trash2 />
              Remove item (F3)
            </Button>
            <Button
              type="button"
              className="bg-amber-500 text-amber-950 hover:bg-amber-600 disabled:bg-zinc-200 disabled:text-zinc-500 disabled:opacity-100"
              disabled={lines.length === 0}
              onClick={() => setAdjustScanOpen(true)}
            >
              <SlidersHorizontal />
              Adjust qty (F4)
            </Button>
            <Button
              type="button"
              className="bg-slate-600 text-white hover:bg-slate-700 disabled:bg-zinc-200 disabled:text-zinc-500 disabled:opacity-100"
              disabled={!canHold || holding}
              onClick={() => void onHoldBill()}
            >
              <Pause />
              {holding ? "Holding…" : "Hold (F5)"}
            </Button>
            <Button
              type="button"
              className="bg-teal-600 text-white hover:bg-teal-700"
              onClick={() => navigate("/sales/held")}
            >
              <History />
              Held bills (F6)
            </Button>
            <Button
              type="button"
              className="bg-indigo-600 text-white hover:bg-indigo-700 disabled:bg-zinc-200 disabled:text-zinc-500 disabled:opacity-100"
              disabled={!warehouseId}
              onClick={() => setPriceCheckOpen(true)}
            >
              <Tag />
              Price check (F11)
            </Button>
            <Button
              type="button"
              className="bg-zinc-200 text-zinc-800 hover:bg-zinc-300"
              onClick={() => setShowCustomerField((v) => !v)}
            >
              <User />
              {showCustomerField ? "Hide customer" : "Customer"}
            </Button>
          </div>

          {showCustomerField ? (
            <div className="space-y-2">
              <Label htmlFor="customerName">Customer name</Label>
              <Input
                id="customerName"
                placeholder="Optional"
                value={customerName}
                onChange={(event) => setCustomerName(event.target.value)}
              />
            </div>
          ) : null}

          <div className="border-border min-h-[220px] max-h-[45vh] flex-1 overflow-auto rounded-lg border lg:min-h-0 lg:max-h-none">
            <table className="bb-table w-full text-left text-sm">
              <thead className="bg-muted/40 text-muted-foreground sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2 font-medium">Product</th>
                  <th className="px-3 py-2 font-medium">Qty</th>
                  <th className="px-3 py-2 font-medium">Disc %</th>
                  <th className="px-3 py-2 font-medium">FOC</th>
                  <th className="px-3 py-2 font-medium">Price</th>
                  <th className="px-3 py-2 font-medium">GST</th>
                  <th className="px-3 py-2 font-medium">Total</th>
                  <th className="px-3 py-2 w-10" />
                </tr>
              </thead>
              <tbody>
                {lines.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="text-muted-foreground px-3 py-8 text-center"
                    >
                      Scan or add items to start a sale
                    </td>
                  </tr>
                ) : (
                  lines.map((line) => {
                    const split = lineGstSplit(line);
                    return (
                    <tr
                      key={line.productSkuId}
                      ref={(node) => {
                        if (node) {
                          lineRowRefs.current.set(line.productSkuId, node);
                        } else {
                          lineRowRefs.current.delete(line.productSkuId);
                        }
                      }}
                      className="border-border border-t"
                    >
                      <td className="px-3 py-2">
                        <p className="font-medium">
                          {formatSkuVariantSizeLabel({
                            productName: line.productName,
                            variantName: line.variantName,
                            sizeValue: line.sizeValue,
                            sizeUnit: line.sizeUnit,
                          })}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {line.sku}
                          {line.barcode ? ` · ${line.barcode}` : ""}
                        </p>
                        {lineInventoryQty(line) > line.quantityAvailable ? (
                          <p className="text-destructive text-xs">
                            Max {line.quantityAvailable} (qty + FOC)
                          </p>
                        ) : null}
                        {line.quantityCorrected ? (
                          <p className="text-muted-foreground text-xs">
                            Qty corrected
                          </p>
                        ) : null}
                        {line.quantity === 0 ? (
                          <p className="text-muted-foreground text-xs">
                            FOC only · not billed
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold">
                            {line.quantity.toLocaleString()}
                          </span>
                          {line.quantity > 0 ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="text-muted-foreground h-7 px-2 text-xs"
                              onClick={() => openAdjustQtyDialog(line)}
                            >
                              Adjust
                            </Button>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {line.discountPercent.toLocaleString()}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={0}
                          step={1}
                          className="h-8 w-16 px-1 text-center tabular-nums"
                          value={numericInputDisplayValue(line.focQuantity)}
                          onFocus={selectZeroNumericOnFocus}
                          onKeyDown={replaceLeadingZeroOnKeyDown}
                          onChange={(event) =>
                            updateLineFoc(line, event.target.value)
                          }
                        />
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {formatMoney(split.exGstUnit)}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {formatMoney(split.gstAmount)}
                      </td>
                      <td className="px-3 py-2 tabular-nums font-medium">
                        {formatMoney(split.inclusiveTotal)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-red-600 hover:bg-red-50 hover:text-red-700"
                          aria-label="Remove line"
                          onClick={() => {
                            void removeBillLine(line, { confirm: true });
                          }}
                        >
                          ×
                        </Button>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <aside className="border-border min-w-0 lg:max-h-full lg:self-start lg:overflow-y-auto space-y-4 rounded-lg border p-4">
          <div>
            <p className="text-muted-foreground text-xs uppercase tracking-wide">
              Invoice
            </p>
            <p className="text-lg font-semibold">
              {editingDraftId
                ? holdNumberRef.current ?? "Held bill"
                : "New sale"}
            </p>
          </div>

          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Subtotal</span>
              <span className="tabular-nums">{formatMoney(subtotal)}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">GST</span>
              <span className="tabular-nums">
                {formatMoney(billGstAmount)}
              </span>
            </div>
            <div className="border-border flex justify-between gap-4 border-t pt-3">
              <span className="text-base font-semibold">Total</span>
              <span className="text-3xl font-bold tabular-nums tracking-tight">
                {formatMoney(billTotal)}
              </span>
            </div>
            {appliedReturn ? (
              <>
                <div className="flex justify-between gap-4 text-sm">
                  <span className="text-muted-foreground">
                    Return credit ({appliedReturn.returnNumber})
                  </span>
                  <span className="font-medium tabular-nums text-green-700 dark:text-green-400">
                    −{formatMoney(returnCredit)}
                  </span>
                </div>
                {cashBackFromCredit > 0 ? (
                  <div className="flex justify-between gap-4 text-sm">
                    <span className="text-muted-foreground">Cash back</span>
                    <span className="font-medium tabular-nums">
                      {formatMoney(cashBackFromCredit)}
                    </span>
                  </div>
                ) : null}
                <div className="border-border flex justify-between gap-4 border-t pt-3">
                  <span className="text-base font-semibold">Amount due</span>
                  <span className="text-2xl font-bold tabular-nums tracking-tight">
                    {formatMoney(amountDue)}
                  </span>
                </div>
              </>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="returnVoucherEntry">Return voucher (optional)</Label>
            <div className="flex gap-2">
              <Input
                id="returnVoucherEntry"
                placeholder="Scan or enter return #"
                value={returnEntry}
                disabled={returnLookupBusy || lines.length === 0}
                onChange={(event) => setReturnEntry(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void lookupReturnVoucher(returnEntry);
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                disabled={
                  returnLookupBusy ||
                  lines.length === 0 ||
                  !returnEntry.trim()
                }
                onClick={() => void lookupReturnVoucher(returnEntry)}
              >
                Apply
              </Button>
              {appliedReturn ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setAppliedReturn(null);
                    paymentsTouchedRef.current = false;
                  }}
                >
                  Clear
                </Button>
              ) : null}
            </div>
          </div>

          <FormEnterNav>
            <div className="space-y-3">
              <h2 className="text-sm font-medium">Payment</h2>
              {cardTerminalStatus.state === "sent" ? (
                <p className="text-muted-foreground text-xs">
                  Card terminal: {formatMoney(cardTerminalStatus.amount)}{" "}
                  sent
                </p>
              ) : cardTerminalStatus.state === "error" ? (
                <p className="text-destructive text-xs" role="alert">
                  {cardTerminalStatus.message} Enter amount on the terminal
                  manually if needed.
                </p>
              ) : null}
              {amountDue > 0 && (payment || isSplitPayment) ? (
                <>
                  <div className="space-y-2">
                    <Label>Method</Label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        ref={cashPaymentButtonRef}
                        type="button"
                        className={cn(
                          "bg-emerald-600 text-white hover:bg-emerald-700",
                          paymentMode === "cash" &&
                            "ring-2 ring-offset-2 ring-offset-background ring-foreground",
                        )}
                        onClick={() => selectPaymentMode("cash")}
                        onKeyDown={(event) =>
                          onPaymentModeButtonKeyDown(event, "cash")
                        }
                      >
                        <Banknote />
                        Cash (F7)
                      </Button>
                      <Button
                        ref={cardPaymentButtonRef}
                        type="button"
                        className={cn(
                          "bg-blue-900 text-white hover:bg-blue-950",
                          paymentMode === "card" &&
                            "ring-2 ring-offset-2 ring-offset-background ring-foreground",
                        )}
                        onClick={() => selectPaymentMode("card")}
                        onKeyDown={(event) =>
                          onPaymentModeButtonKeyDown(event, "card")
                        }
                      >
                        <CreditCard />
                        Card (F8)
                      </Button>
                      <Button
                        ref={splitPaymentButtonRef}
                        type="button"
                        className={cn(
                          "bg-orange-600 text-white hover:bg-orange-700",
                          paymentMode === "split" &&
                            "ring-2 ring-offset-2 ring-offset-background ring-foreground",
                        )}
                        onClick={() => selectPaymentMode("split")}
                        onKeyDown={(event) =>
                          onPaymentModeButtonKeyDown(event, "split")
                        }
                      >
                        <Split />
                        Split (F9)
                      </Button>
                    </div>
                  </div>
                  {isSplitPayment && splitAmounts ? (
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="splitCashAmount">Cash amount</Label>
                        <Input
                          key="split-cash"
                          ref={splitCashAmountRef}
                          id="splitCashAmount"
                          type="number"
                          min={0}
                          step="any"
                          placeholder="Cash portion"
                          className="h-12 text-lg tabular-nums"
                          value={
                            splitAmounts.cash === 0 ? "" : splitAmounts.cash
                          }
                          onFocus={(event) => {
                            event.currentTarget.select();
                          }}
                          onKeyDown={onSplitCashAmountKeyDown}
                          onChange={(event) =>
                            updateSplitCashAmount(event.target.value)
                          }
                        />
                        {splitCashOverDue ? (
                          <p className="text-destructive text-xs" role="alert">
                            Cash cannot exceed amount due (
                            {formatMoney(amountDue)})
                          </p>
                        ) : splitAmounts.cash <= 0 ? (
                          <p className="text-muted-foreground text-xs">
                            Enter cash portion (must be greater than zero)
                          </p>
                        ) : null}
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="splitCardAmount">Card amount</Label>
                        <Input
                          id="splitCardAmount"
                          type="number"
                          readOnly
                          tabIndex={-1}
                          className="bg-muted/50 h-12 text-lg tabular-nums"
                          value={numericInputDisplayValue(splitAmounts.card)}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="splitCardReference">Card reference</Label>
                        <Input
                          id="splitCardReference"
                          placeholder="Optional"
                          value={splitAmounts.cardReference}
                          onChange={(event) =>
                            updateSplitCardReference(event.target.value)
                          }
                        />
                      </div>
                    </>
                  ) : payment ? (
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="paymentAmount">
                          {isCashPayment ? "Cash received" : "Amount"}
                        </Label>
                        <Input
                          ref={paymentAmountRef}
                          id="paymentAmount"
                          type="number"
                          min={0}
                          max={isCashPayment ? cashMaxTender : amountDue}
                          step="any"
                          placeholder={isCashPayment ? "Tendered" : "Amount"}
                          className="h-12 text-lg tabular-nums"
                          value={numericInputDisplayValue(payment.amount)}
                          onFocus={selectZeroNumericOnFocus}
                          onKeyDown={onPaymentAmountKeyDown}
                          onChange={(event) => {
                            const amount = round4(
                              parseNumericInputChange(event.target.value),
                            );
                            paymentsTouchedRef.current = true;
                            setPayments([{ ...payment, amount }]);
                          }}
                        />
                        {cashOverMax ? (
                          <p className="text-destructive text-xs" role="alert">
                            Max tender {formatMoney(cashMaxTender)}
                          </p>
                        ) : null}
                      </div>
                      {paymentMode === "card" ? (
                        <div className="space-y-2">
                          <Label htmlFor="paymentReference">Reference</Label>
                          <Input
                            id="paymentReference"
                            placeholder="Optional"
                            value={payment.reference}
                            onChange={(event) => {
                              paymentsTouchedRef.current = true;
                              setPayments([
                                { ...payment, reference: event.target.value },
                              ]);
                            }}
                          />
                        </div>
                      ) : null}
                      {isCashPayment ? (
                        <div className="rounded-md bg-muted/50 px-3 py-3 text-lg">
                          {amountDue === 0 && appliedReturn ? (
                            <div className="flex justify-between gap-4 font-semibold">
                              <span>Cash back from credit</span>
                              <span className="text-xl tabular-nums">
                                {formatMoney(cashBackFromCredit)}
                              </span>
                            </div>
                          ) : tendered >= amountDue ? (
                            <div className="flex justify-between gap-4 font-semibold">
                              <span>Change</span>
                              <span className="text-xl text-green-700 tabular-nums dark:text-green-400">
                                {formatMoney(cashChange)}
                              </span>
                            </div>
                          ) : (
                            <div className="flex justify-between gap-4 font-semibold">
                              <span>Short</span>
                              <span className="text-xl text-amber-700 tabular-nums dark:text-amber-300">
                                {formatMoney(cashShortfall)}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : cardRemaining !== 0 ? (
                        <p className="text-amber-700 text-sm dark:text-amber-300">
                          Remaining: {formatMoney(cardRemaining)}
                        </p>
                      ) : null}
                    </>
                  ) : null}
                </>
              ) : (
                <p className="text-muted-foreground text-sm">
                  Add items to enable payment
                </p>
              )}
            </div>
          </FormEnterNav>

          <div className="flex flex-col gap-2">
            <Button
              type="button"
              size="lg"
              className="w-full bg-emerald-700 text-white hover:bg-emerald-800 disabled:bg-zinc-200 disabled:text-zinc-500 disabled:opacity-100"
              disabled={saving || !canPost}
              onClick={() => void onConfirm()}
            >
              <Check />
              {saving ? "Posting…" : "Post sale (F10)"}
            </Button>
          </div>
        </aside>
      </div>

      <KeyboardHints
        hints={[
          "Ctrl+B scan",
          KEYBOARD_HINT_SAVE,
          "F1 add · F2 FOC · F3 remove · F4 adjust qty · F5 hold · F6 held · F11 price check · F7 cash · F8 card · F9 split · F10 post · Enter: scan → pay → post",
          KEYBOARD_HINT_ENTER,
        ]}
      />

      <PriceCheckDialog
        open={priceCheckOpen}
        warehouseId={warehouseId}
        onClose={() => {
          setPriceCheckOpen(false);
          focusScanInput();
        }}
      />

      <ScanBarcodePanel
        open={removeScanOpen}
        onOpenChange={setRemoveScanOpen}
        title="Remove item"
        description="Scan the barcode of an item on this bill to remove it."
        layer="dialog"
        returnFocusTo="#saleScanInput"
        onComplete={(code) => void onRemoveBarcodeEnter(code)}
      />

      <ScanBarcodePanel
        open={adjustScanOpen}
        onOpenChange={setAdjustScanOpen}
        title="Adjust quantity"
        description="Scan the barcode of an item on this bill to correct its quantity."
        layer="dialog"
        returnFocusTo="#saleScanInput"
        onComplete={(code) => void onAdjustBarcodeEnter(code)}
      />

      <AdjustSaleQtyDialog
        open={adjustQtyOpen}
        line={adjustQtyLine}
        busy={adjustingQty}
        onOpenChange={(open) => {
          setAdjustQtyOpen(open);
          if (!open) {
            setAdjustQtyLine(null);
            focusScanInput();
          }
        }}
        onApply={async (newQuantity) => {
          if (!adjustQtyLine) return;
          setAdjustingQty(true);
          try {
            const ok = await adjustBillLineQuantity(adjustQtyLine, newQuantity);
            if (ok) {
              setAdjustQtyOpen(false);
              setAdjustQtyLine(null);
              focusScanInput();
            }
          } finally {
            setAdjustingQty(false);
          }
        }}
      />

      <AddSaleItemDialog
        open={itemOpen}
        warehouseId={warehouseId}
        excludeDraftSaleId={activeDraftId}
        onClose={() => {
          setItemOpen(false);
          focusScanInput();
        }}
        onAddMany={onAddManyFromDialog}
      />

      <AddSaleItemDialog
        mode="foc"
        open={focItemOpen}
        warehouseId={warehouseId}
        excludeDraftSaleId={activeDraftId}
        onClose={() => {
          setFocItemOpen(false);
          focusScanInput();
        }}
        onAddMany={onAddManyFocFromDialog}
      />

      {tillSession && user ? (
        <CollectCashDialog
          open={collectDialogOpen}
          onOpenChange={setCollectDialogOpen}
          session={tillSession}
          cashierUserId={user.id}
          cashierName={user.fullName?.trim() || user.username}
          requireApproval={requireTillWithdrawApproval}
          onSuccess={setTillSession}
        />
      ) : null}
    </div>
  );
}
