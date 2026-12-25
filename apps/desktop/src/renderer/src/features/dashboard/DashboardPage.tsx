import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type {
  CashierDashboardSummary,
  DashboardSummary,
  ManagerDashboardSummary,
  OwnerBusinessOverview,
} from "@blackbox/shared";
import { businessDateIso, formatMoney } from "@blackbox/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@blackbox/ui/card";
import { cn } from "@blackbox/ui/lib/utils";
import { Skeleton } from "@blackbox/ui/skeleton";
import { dashboardApi } from "@renderer/lib/api/dashboard";
import { ApiError } from "@renderer/lib/api/client";
import { useCatalogSync } from "@renderer/lib/sync/catalog-sync";
import { useSyncDataVersion } from "@renderer/lib/sync/sync-status";
import { resolveDataSourceMode } from "@renderer/lib/local-db/data-source";
import { useSession } from "@renderer/lib/session/context";
import { useSalesAccess } from "@renderer/lib/use-sales-access";
import {
  KEYBOARD_HINT_APP_NAV,
  KeyboardHints,
} from "@renderer/components/keyboard-hints";
import { DashboardHeaderActions } from "@renderer/components/dashboard-header-actions";
import { useNotifyError } from "@blackbox/ui/notify";

type LocalDbStatus = Awaited<
  ReturnType<NonNullable<NonNullable<Window["blackbox"]>["localDb"]>["getStatus"]>
>;

const CARDS: {
  key: keyof DashboardSummary;
  label: string;
  hint: string;
}[] = [
  { key: "totalProducts", label: "Products", hint: "Catalog products" },
  {
    key: "lowStockItems",
    label: "Low stock",
    hint: "At or below reorder",
  },
  {
    key: "pendingPurchaseOrders",
    label: "Open purchase orders",
    hint: "Not fully received yet",
  },
  {
    key: "recentReceipts",
    label: "Purchase vouchers",
    hint: "Finished in the last 30 days",
  },
];

function MetricStrip({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border/80 bg-border/70 shadow-[0_12px_32px_-18px_oklch(0.32_0.03_262/0.16)]">
      <div className={cn("grid gap-px", className)}>{children}</div>
    </div>
  );
}

function MetricCell({
  label,
  value,
  hint,
  loading,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  loading?: boolean;
}) {
  return (
    <div className="bg-card px-6 py-5">
      <p className="text-muted-foreground text-sm font-medium">{label}</p>
      {loading ? (
        <Skeleton className="mt-3 h-9 w-28" />
      ) : (
        <p className="mt-2 text-3xl font-bold tracking-tight tabular-nums">
          {value}
        </p>
      )}
      {hint ? (
        <p className="text-muted-foreground mt-1 text-xs">{hint}</p>
      ) : null}
    </div>
  );
}

type CashierCard = {
  key: keyof CashierDashboardSummary;
  label: string;
  hint: string;
  format: "money" | "count";
};

const CASHIER_PRIMARY_CARDS: CashierCard[] = [
  {
    key: "cashInHandAmount",
    label: "Cash in hand",
    hint: "Cash in the open till",
    format: "money",
  },
  {
    key: "totalSalesAmount",
    label: "Total sales",
    hint: "Posted sales on the open till",
    format: "money",
  },
  {
    key: "heldBillsCount",
    label: "Held bills",
    hint: "Your held bills on this device",
    format: "count",
  },
];

const CASHIER_DETAIL_CARDS: CashierCard[] = [
  {
    key: "openingBalanceAmount",
    label: "Opening balance",
    hint: "Float for the open till. Zero after the till is closed.",
    format: "money",
  },
  {
    key: "cashInjectedAmount",
    label: "Cash added",
    hint: "Extra cash a manager put in this till.",
    format: "money",
  },
  {
    key: "cashReceivedAmount",
    label: "Cash received",
    hint: "Cash payments on the open till",
    format: "money",
  },
  {
    key: "cardPaymentsAmount",
    label: "Card payments",
    hint: "Card payments on the open till",
    format: "money",
  },
  {
    key: "refundTotalAmount",
    label: "Refunds paid",
    hint: "Cash refunds on the open till",
    format: "money",
  },
  {
    key: "cashWithdrawnAmount",
    label: "Cash taken out today",
    hint: "Cash a manager took out of your till today.",
    format: "money",
  },
];

export function DashboardPage() {
  const dataVersion = useSyncDataVersion();
  const { user } = useSession();
  const {
    cashierOnly,
    showManagerDashboard,
    showInventoryDashboard,
  } = useSalesAccess();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [cashierSummary, setCashierSummary] =
    useState<CashierDashboardSummary | null>(null);
  const [managerSummary, setManagerSummary] =
    useState<ManagerDashboardSummary | null>(null);
  const [, setOwnerOverview] = useState<OwnerBusinessOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [loading, setLoading] = useState(true);
  const [localDbStatus, setLocalDbStatus] = useState<LocalDbStatus | null>(
    null,
  );
  const [localDbLoading, setLocalDbLoading] = useState(true);
  const catalog = useCatalogSync();
  const loadedOnceRef = useRef(false);

  const loadSummary = useCallback(async () => {
    if (!loadedOnceRef.current) setLoading(true);
    setError(null);
    try {
      const mode = await resolveDataSourceMode();
      const localDb = window.blackbox?.localDb;
      let localDbConnected = false;
      if (localDb?.getStatus) {
        try {
          const status = await localDb.getStatus();
          localDbConnected = status.connected;
        } catch {
          localDbConnected = false;
        }
      }
      if (cashierOnly && user?.id) {
        if (localDbConnected && localDb?.getCashierDashboardSummary) {
          setCashierSummary(
            await localDb.getCashierDashboardSummary(user.id),
          );
        } else {
          setCashierSummary({
            date: businessDateIso(),
            totalSalesAmount: 0,
            nonFbrSalesAmount: 0,
            cashReceivedAmount: 0,
            cardPaymentsAmount: 0,
            heldBillsCount: 0,
            refundTotalAmount: 0,
            openingBalanceAmount: 0,
            cashInjectedAmount: 0,
            cashWithdrawnAmount: 0,
            cashInHandAmount: 0,
          });
        }
        setSummary(null);
        setManagerSummary(null);
      } else {
        setCashierSummary(null);

        if (showManagerDashboard && user?.id) {
          const emptyManagerSummary = (): ManagerDashboardSummary => ({
            date: businessDateIso(),
            tillCashCollectedAmount: 0,
            customerReturnCount: 0,
            drawerBalance: 0,
            drawers: [],
            cashierTills: [],
            cashSubmittedToday: 0,
            cashSubmissionsToday: [],
            ownerCashBalance: 0,
            salesCount: 0,
            salesTotal: 0,
            cashPayments: 0,
            cardPayments: 0,
            refundCount: 0,
            refundTotal: 0,
          });

          let managerLoaded = false;
          if (localDbConnected && localDb?.getManagerDashboardSummary) {
            try {
              setManagerSummary(
                await localDb.getManagerDashboardSummary(
                  user.id,
                  user.permissions.includes("web.access"),
                  user.fullName || user.username,
                ),
              );
              setOwnerOverview(null);
              managerLoaded = true;
            } catch {
              managerLoaded = false;
            }
          }
          if (!managerLoaded) {
            try {
              const [manager, overview] = await Promise.all([
                dashboardApi.getManagerSummary(),
                dashboardApi.getOwnerOverview().catch(() => null),
              ]);
              setManagerSummary(manager);
              setOwnerOverview(overview);
            } catch {
              setManagerSummary(emptyManagerSummary());
              setOwnerOverview(null);
            }
          }
        } else {
          setManagerSummary(null);
          setOwnerOverview(null);
        }

        if (showInventoryDashboard) {
          if (mode === "local" && window.blackbox?.localDb?.getDashboardSummary) {
            setSummary(await window.blackbox.localDb.getDashboardSummary());
          } else {
            setSummary(await dashboardApi.getSummary());
          }
        } else {
          setSummary(null);
        }
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Failed to load dashboard");
      }
    } finally {
      loadedOnceRef.current = true;
      setLoading(false);
    }
  }, [cashierOnly, showInventoryDashboard, showManagerDashboard, user?.id]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, dataVersion]);

  useEffect(() => {
    let cancelled = false;
    setLocalDbLoading(true);

    const probe = window.blackbox?.localDb?.getStatus;
    if (!probe) {
      const inElectron = navigator.userAgent.includes("Electron");
      setLocalDbStatus({
        connected: false,
        path: null,
        error: inElectron
          ? "Local database bridge did not load. Check the dev terminal for a [preload] error."
          : "Browser preview: the local database runs only in the desktop app window.",
      });
      setLocalDbLoading(false);
      return;
    }

    void probe()
      .then(async (status) => {
        if (cancelled) return;
        setLocalDbStatus(status);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLocalDbStatus({
          connected: false,
          path: null,
          error:
            err instanceof Error
              ? err.message
              : "Failed to read local database status",
        });
      })
      .finally(() => {
        if (!cancelled) setLocalDbLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const cashierTills = managerSummary?.cashierTills ?? [];
  const openCashierTills = cashierTills.filter(
    (till) => till.currentCashBalance > 0,
  );
  const isOwner = user?.permissions.includes("web.access") ?? false;
  const uncollectedTillTotal = cashierTills.reduce(
    (sum, till) => sum + till.currentCashBalance,
    0,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {cashierOnly
              ? "This open till."
              : showManagerDashboard && showInventoryDashboard
                ? "Today's till summary and inventory overview."
                : showManagerDashboard
                  ? "Today's till and refund summary."
                  : "Inventory overview."}
          </p>
          {cashierOnly && cashierSummary ? (
            <p className="text-muted-foreground mt-1 text-xs">
              {new Date(`${cashierSummary.date}T12:00:00`).toLocaleDateString()}
            </p>
          ) : null}
        </div>
        <div className="shrink-0">
          <DashboardHeaderActions />
        </div>
      </div>

      {!localDbLoading && localDbStatus && !localDbStatus.connected ? (
        <div
          role="alert"
          className="border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200 rounded-lg border px-4 py-3 text-sm"
        >
          <p className="font-medium">Local database not available</p>
          <p className="mt-1 text-xs opacity-90">
            {localDbStatus && !localDbStatus.connected
              ? localDbStatus.error
              : "Unable to reach the local SQLite database."}
          </p>
          {localDbStatus?.path ? (
            <p className="mt-2 break-all font-mono text-xs opacity-90">
              Expected file: {localDbStatus.path}
            </p>
          ) : null}
        </div>
      ) : null}

      {catalog.error ? (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
        >
          Sync failed — {catalog.error}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
        >
          {error}
        </div>
      ) : null}

      {cashierOnly ? (
        <div className="space-y-4">
          {[
            { cards: CASHIER_PRIMARY_CARDS, className: "sm:grid-cols-3" },
            {
              cards: CASHIER_DETAIL_CARDS,
              className: "sm:grid-cols-2 lg:grid-cols-3",
            },
          ].map((row) => (
            <MetricStrip key={row.cards[0]?.key} className={row.className}>
              {row.cards.map((card) => (
                <MetricCell
                  key={card.key}
                  label={card.label}
                  hint={card.hint}
                  loading={loading}
                  value={
                    card.format === "money"
                      ? `Rs ${formatMoney(Number(cashierSummary?.[card.key] ?? 0))}`
                      : (cashierSummary?.[card.key] ?? "—")
                  }
                />
              ))}
            </MetricStrip>
          ))}
        </div>
      ) : (
        <div className="space-y-8">
          {showManagerDashboard ? (
            <div className="space-y-4">
              {isOwner ? (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <Card className="gap-3 py-5">
                  <CardHeader className="px-5 pb-0">
                    <CardTitle className="text-sm font-medium">
                      Owner Drawer Balance
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-5">
                    {loading ? (
                      <Skeleton className="h-8 w-full" />
                    ) : (
                      <>
                        <p className="text-3xl font-semibold tracking-tight tabular-nums">
                          Rs {formatMoney(managerSummary?.ownerCashBalance ?? 0)}
                        </p>
                        <p className="text-muted-foreground mt-1 text-xs">
                          Cash on hand. It stays until you spend it.
                        </p>
                      </>
                    )}
                  </CardContent>
                </Card>
                <Card className="gap-3 py-5">
                  <CardHeader className="px-5 pb-0">
                    <CardTitle className="text-sm font-medium">
                      Cash in cashier tills
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-5">
                    {loading ? (
                      <Skeleton className="h-8 w-full" />
                    ) : cashierTills.length === 0 ? (
                      <p className="text-muted-foreground text-sm">
                        No cash in cashier tills.
                      </p>
                    ) : (
                      <ul className="divide-y text-sm">
                        {cashierTills.map((till) => (
                          <li
                            key={`${till.userId}-${till.tillName}-${till.status}`}
                            className="flex items-center justify-between gap-4 py-2"
                          >
                            <span>
                              {till.userName}
                              <span className="text-muted-foreground">
                                {" "}
                                · {till.tillName}
                              </span>
                            </span>
                            <span className="tabular-nums">
                              Rs {formatMoney(till.currentCashBalance)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
                <Card className="gap-3 py-5">
                  <CardHeader className="px-5 pb-0">
                    <CardTitle className="text-sm font-medium">
                      Cash in manager drawers
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-5">
                    {loading ? (
                      <Skeleton className="h-8 w-full" />
                    ) : (managerSummary?.drawers.length ?? 0) === 0 ? (
                      <p className="text-muted-foreground text-sm">
                        No cash in manager drawers.
                      </p>
                    ) : (
                      <ul className="divide-y text-base">
                        {managerSummary?.drawers.map((drawer) => (
                          <li
                            key={drawer.managerUserId}
                            className="flex items-center justify-between gap-4 py-2.5"
                          >
                            <span className="font-medium">{drawer.managerName}</span>
                            <span className="text-lg font-bold tabular-nums">
                              Rs {formatMoney(drawer.balance)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
                <Card className="gap-3 py-5">
                  <CardHeader className="px-5 pb-0">
                    <CardTitle className="text-sm font-medium">
                      Cash handed over today
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-5">
                    {loading ? (
                      <Skeleton className="h-8 w-full" />
                    ) : (
                      <>
                        <p className="text-3xl font-semibold tracking-tight tabular-nums">
                          Rs {formatMoney(managerSummary?.cashSubmittedToday ?? 0)}
                        </p>
                        <p className="text-muted-foreground mt-1 text-xs">
                          Cash managers handed to the owner today.
                        </p>
                      </>
                    )}
                  </CardContent>
                </Card>
                </div>
              ) : (
                <MetricStrip className="sm:grid-cols-2 xl:grid-cols-4">
                  <MetricCell
                    label="Drawer balance"
                    loading={loading}
                    value={`Rs ${formatMoney(managerSummary?.drawerBalance ?? 0)}`}
                    hint="Cash in hand"
                  />
                  <MetricCell
                    label="Cash still in tills"
                    loading={loading}
                    value={`Rs ${formatMoney(uncollectedTillTotal)}`}
                    hint="Not collected into a drawer yet"
                  />
                  <MetricCell
                    label="Till cash collected (today)"
                    loading={loading}
                    value={`Rs ${formatMoney(managerSummary?.tillCashCollectedAmount ?? 0)}`}
                    hint="Cash you collected from tills today"
                  />
                  <MetricCell
                    label="Cash handed to the owner today"
                    loading={loading}
                    value={`Rs ${formatMoney(managerSummary?.cashSubmittedToday ?? 0)}`}
                    hint="Cash you handed to the owner today"
                  />
                </MetricStrip>
              )}
              {isOwner ? null : (
              <Card className="gap-3 py-5">
                <CardHeader className="px-5 pb-0">
                  <CardTitle className="text-sm font-medium">
                    Cash still in tills
                  </CardTitle>
                </CardHeader>
                <CardContent className="px-5">
                  {loading ? (
                    <Skeleton className="h-8 w-full" />
                  ) : openCashierTills.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                      No uncollected till cash.
                    </p>
                  ) : (
                    <ul className="divide-y text-sm">
                      {openCashierTills.map((till) => (
                        <li
                          key={`${till.userId}-${till.tillName}-${till.status}`}
                          className="flex items-center justify-between gap-4 py-2"
                        >
                          <span>
                            {till.userName}
                            <span className="text-muted-foreground">
                              {" "}
                              · {till.tillName}
                            </span>
                          </span>
                          <span className="tabular-nums">
                            Rs {formatMoney(till.currentCashBalance)}
                          </span>
                        </li>
                      ))}
                      <li className="flex items-center justify-between gap-4 py-2 font-medium">
                        <span>Total not collected</span>
                        <span className="tabular-nums">
                          Rs {formatMoney(uncollectedTillTotal)}
                        </span>
                      </li>
                    </ul>
                  )}
                </CardContent>
              </Card>
              )}
              <MetricStrip
                className={
                  isOwner
                    ? "sm:grid-cols-2 xl:grid-cols-4"
                    : "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
                }
              >
                <MetricCell
                  label="Sales"
                  loading={loading}
                  value={`Rs ${formatMoney(managerSummary?.salesTotal ?? 0)}`}
                  hint={
                    (managerSummary?.salesCount ?? 0) === 1
                      ? "1 completed sale today, all cashiers"
                      : `${managerSummary?.salesCount ?? 0} completed sales today, all cashiers`
                  }
                />
                <MetricCell
                  label="Cash payments"
                  loading={loading}
                  value={`Rs ${formatMoney(managerSummary?.cashPayments ?? 0)}`}
                  hint="Cash customers paid today"
                />
                <MetricCell
                  label="Card payments"
                  loading={loading}
                  value={`Rs ${formatMoney(managerSummary?.cardPayments ?? 0)}`}
                  hint="Card payments on posted sales"
                />
                <MetricCell
                  label="Refunds"
                  loading={loading}
                  value={`Rs ${formatMoney(managerSummary?.refundTotal ?? 0)}`}
                  hint={
                    (managerSummary?.refundCount ?? 0) === 1
                      ? "1 completed refund today, all cashiers"
                      : `${managerSummary?.refundCount ?? 0} completed refunds today, all cashiers`
                  }
                />
                {isOwner ? null : (
                  <MetricCell
                    label="Returns issued (today)"
                    loading={loading}
                    value={managerSummary?.customerReturnCount ?? "—"}
                    hint="Pending and completed return vouchers you issued today"
                  />
                )}
              </MetricStrip>
            </div>
          ) : null}

          {showInventoryDashboard ? (
            <div className="space-y-4">
              <MetricStrip className="sm:grid-cols-2 lg:grid-cols-4">
              {CARDS.map((card) => (
                <MetricCell
                  key={card.key}
                  label={card.label}
                  hint={card.hint}
                  loading={loading}
                  value={summary?.[card.key] ?? "—"}
                />
              ))}
              </MetricStrip>
            </div>
          ) : null}
        </div>
      )}

      <KeyboardHints hints={[KEYBOARD_HINT_APP_NAV]} />
    </div>
  );
}
