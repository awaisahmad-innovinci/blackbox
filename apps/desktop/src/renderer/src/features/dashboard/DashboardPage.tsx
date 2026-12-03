import { useCallback, useEffect, useState } from "react";
import type {
  CashierDashboardSummary,
  DashboardSummary,
  ManagerDashboardSummary,
  OwnerBusinessOverview,
} from "@blackbox/shared";
import { formatMoney } from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@blackbox/ui/card";
import { Skeleton } from "@blackbox/ui/skeleton";
import { dashboardApi } from "@renderer/lib/api/dashboard";
import { ApiError } from "@renderer/lib/api/client";
import { useCatalogSync } from "@renderer/lib/sync/catalog-sync";
import { useSyncDataVersion } from "@renderer/lib/sync/sync-status";
import {
  resolveDataSourceMode,
  type DataSourceMode,
} from "@renderer/lib/local-db/data-source";
import { useSession } from "@renderer/lib/session/context";
import { useSalesAccess } from "@renderer/lib/use-sales-access";
import {
  KEYBOARD_HINT_APP_NAV,
  KeyboardHints,
} from "@renderer/components/keyboard-hints";
import { DashboardHeaderActions } from "@renderer/components/dashboard-header-actions";

type LocalDbStatus = Awaited<
  ReturnType<NonNullable<NonNullable<Window["blackbox"]>["localDb"]>["getStatus"]>
>;

const MANAGER_CARDS: {
  key: "tillCashCollectedAmount" | "customerReturnCount" | "drawerBalance";
  label: string;
  hint: string;
  format: "money" | "count";
}[] = [
  {
    key: "tillCashCollectedAmount",
    label: "Till cash collected (today)",
    hint: "Cash you collected from tills today",
    format: "money",
  },
  {
    key: "customerReturnCount",
    label: "Returns issued (today)",
    hint: "Pending and completed return vouchers today",
    format: "count",
  },
  {
    key: "drawerBalance",
    label: "Drawer balance",
    hint: "Cash in hand",
    format: "money",
  },
];

const CARDS: {
  key: keyof DashboardSummary;
  label: string;
  hint: string;
}[] = [
  { key: "totalProducts", label: "Products", hint: "Catalog products" },
  { key: "totalSkus", label: "SKUs", hint: "Sellable variants" },
  { key: "lowStockItems", label: "Low stock", hint: "At or below reorder" },
  {
    key: "pendingPurchaseOrders",
    label: "Pending POs",
    hint: "Draft / submitted / partial",
  },
  {
    key: "recentReceipts",
    label: "Completed purchase vouchers",
    hint: "Completed in last 30 days",
  },
];

const CASHIER_CARDS: {
  key: keyof CashierDashboardSummary;
  label: string;
  hint: string;
  format: "money" | "count";
}[] = [
  {
    key: "openingBalanceAmount",
    label: "Opening balance",
    hint: "Float for the open till. Zero after the till is closed.",
    format: "money",
  },
  {
    key: "cashInjectedAmount",
    label: "Cash injected",
    hint: "Manager cash added this till session. Zero after the till is closed.",
    format: "money",
  },
  {
    key: "totalSalesAmount",
    label: "Total sales",
    hint: "Posted sales on the open till",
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
    key: "heldBillsCount",
    label: "Held bills",
    hint: "Your held bills on this device",
    format: "count",
  },
  {
    key: "refundTotalAmount",
    label: "Refunds paid",
    hint: "Cash refunds on the open till",
    format: "money",
  },
  {
    key: "cashWithdrawnAmount",
    label: "Cash withdrawn (today)",
    hint: "Cash collected from your tills today. It stays until the day ends.",
    format: "money",
  },
  {
    key: "cashInHandAmount",
    label: "Cash in hand",
    hint: "Cash in the open till",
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
  const [ownerOverview, setOwnerOverview] =
    useState<OwnerBusinessOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dataSource, setDataSource] = useState<DataSourceMode>("api");
  const [localDbStatus, setLocalDbStatus] = useState<LocalDbStatus | null>(
    null,
  );
  const [localDbLoading, setLocalDbLoading] = useState(true);
  const catalog = useCatalogSync();

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const mode = await resolveDataSourceMode();
      setDataSource(mode);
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
            date: new Date().toISOString().slice(0, 10),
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
            date: new Date().toISOString().slice(0, 10),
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
              ? "Today's sales summary."
              : showManagerDashboard && showInventoryDashboard
                ? "Today's till summary and inventory overview."
                : showManagerDashboard
                  ? "Today's till and refund summary."
                  : "Inventory overview."}
          </p>
          {/* {cashierOnly ? (
            <p className="text-muted-foreground mt-1 text-xs">
              {cashierSummary
                ? new Date(`${cashierSummary.date}T12:00:00`).toLocaleDateString()
                : null}
              {cashierSummary ? " · " : ""}
              {localDbStatus?.connected
                ? "Showing local sales data"
                : "Local database unavailable — totals may be incomplete"}
            </p>
          ) : showManagerDashboard && managerSummary ? (
            <p className="text-muted-foreground mt-1 text-xs">
              {new Date(`${managerSummary.date}T12:00:00`).toLocaleDateString()}
            </p>
          ) : !cashierOnly ? (
            <p className="text-muted-foreground mt-1 text-xs">
              {dataSource === "local" ? "Showing local data" : "Showing API data"}
            </p>
          ) : null} */}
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
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CASHIER_CARDS.map((card) => (
            <Card key={card.key} className="gap-3 py-5">
              <CardHeader className="px-5 pb-0">
                <CardTitle className="text-muted-foreground text-sm font-medium">
                  {card.label}
                </CardTitle>
              </CardHeader>
              <CardContent className="px-5">
                {loading ? (
                  <Skeleton className="h-9 w-24" />
                ) : (
                  <p className="text-3xl font-semibold tracking-tight tabular-nums">
                    {card.format === "money"
                      ? `Rs ${formatMoney(Number(cashierSummary?.[card.key] ?? 0))}`
                      : (cashierSummary?.[card.key] ?? "—")}
                  </p>
                )}
                <p className="text-muted-foreground mt-1 text-xs">{card.hint}</p>
              </CardContent>
            </Card>
          ))}
        </div>
        </div>
      ) : (
        <div className="space-y-8">
          {showManagerDashboard ? (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Card className="gap-3 py-5">
                  <CardHeader className="px-5 pb-0">
                    <CardTitle className="text-muted-foreground text-sm font-medium">
                      Sales
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-5">
                    {loading ? (
                      <Skeleton className="h-9 w-24" />
                    ) : (
                      <p className="text-3xl font-semibold tracking-tight tabular-nums">
                        Rs {formatMoney(managerSummary?.salesTotal ?? 0)}
                      </p>
                    )}
                    <p className="text-muted-foreground mt-1 text-xs">
                      {(managerSummary?.salesCount ?? 0) === 1
                        ? "1 posted bill today, all cashiers"
                        : `${managerSummary?.salesCount ?? 0} posted bills today, all cashiers`}
                    </p>
                  </CardContent>
                </Card>
                <Card className="gap-3 py-5">
                  <CardHeader className="px-5 pb-0">
                    <CardTitle className="text-muted-foreground text-sm font-medium">
                      Cash payments
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-5">
                    {loading ? (
                      <Skeleton className="h-9 w-24" />
                    ) : (
                      <p className="text-3xl font-semibold tracking-tight tabular-nums">
                        Rs {formatMoney(managerSummary?.cashPayments ?? 0)}
                      </p>
                    )}
                    <p className="text-muted-foreground mt-1 text-xs">
                      Cash taken on posted sales
                    </p>
                  </CardContent>
                </Card>
                <Card className="gap-3 py-5">
                  <CardHeader className="px-5 pb-0">
                    <CardTitle className="text-muted-foreground text-sm font-medium">
                      Card payments
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-5">
                    {loading ? (
                      <Skeleton className="h-9 w-24" />
                    ) : (
                      <p className="text-3xl font-semibold tracking-tight tabular-nums">
                        Rs {formatMoney(managerSummary?.cardPayments ?? 0)}
                      </p>
                    )}
                    <p className="text-muted-foreground mt-1 text-xs">
                    Card payments on posted sales
                    </p>
                  </CardContent>
                </Card>
                <Card className="gap-3 py-5">
                  <CardHeader className="px-5 pb-0">
                    <CardTitle className="text-muted-foreground text-sm font-medium">
                      Refunds
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-5">
                    {loading ? (
                      <Skeleton className="h-9 w-24" />
                    ) : (
                      <p className="text-3xl font-semibold tracking-tight tabular-nums">
                        Rs {formatMoney(managerSummary?.refundTotal ?? 0)}
                      </p>
                    )}
                    <p className="text-muted-foreground mt-1 text-xs">
                      {(managerSummary?.refundCount ?? 0) === 1
                        ? "1 completed refund today, all cashiers"
                        : `${managerSummary?.refundCount ?? 0} completed refunds today, all cashiers`}
                    </p>
                  </CardContent>
                </Card>
              </div>
              {isOwner ? null : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {MANAGER_CARDS.map((card) => (
                  <Card key={card.key} className="gap-3 py-5">
                    <CardHeader className="px-5 pb-0">
                      <CardTitle className="text-muted-foreground text-sm font-medium">
                        {card.label}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="px-5">
                      {loading ? (
                        <Skeleton className="h-9 w-24" />
                      ) : (
                        <p className="text-3xl font-semibold tracking-tight tabular-nums">
                          {card.format === "money"
                            ? `Rs ${formatMoney(Number(managerSummary?.[card.key] ?? 0))}`
                            : (managerSummary?.[card.key] ?? "—")}
                        </p>
                      )}
                      <p className="text-muted-foreground mt-1 text-xs">
                        {card.hint}
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>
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
              {isOwner ? (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
                </div>
              ) : null}
            </div>
          ) : null}

          {showInventoryDashboard ? (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {CARDS.map((card) => (
                <Card key={card.key} className="gap-3 py-5">
                  <CardHeader className="px-5 pb-0">
                    <CardTitle className="text-muted-foreground text-sm font-medium">
                      {card.label}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="px-5">
                    {loading ? (
                      <Skeleton className="h-9 w-16" />
                    ) : (
                      <p className="text-3xl font-semibold tracking-tight tabular-nums">
                        {summary?.[card.key] ?? "—"}
                      </p>
                    )}
                    <p className="text-muted-foreground mt-1 text-xs">
                      {card.hint}
                    </p>
                  </CardContent>
                </Card>
              ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      <KeyboardHints hints={[KEYBOARD_HINT_APP_NAV]} />
    </div>
  );
}
