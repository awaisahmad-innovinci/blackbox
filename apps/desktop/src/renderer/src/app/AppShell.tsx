import { useEffect, useMemo, useRef, useState } from "react";
import { useNotifyError } from "@blackbox/ui/notify";
import { Loader2, RefreshCw } from "lucide-react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { cn } from "@blackbox/ui/lib/utils";
import { handleEnterNavKeyDown } from "@blackbox/ui/lib/form-keyboard";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@blackbox/ui/dropdown-menu";
import { importantPageName } from "@blackbox/shared";
import { logActivityEvent } from "@renderer/lib/api/activity-logs";
import { useSession } from "@renderer/lib/session/context";
import {
  enqueueMasterDataLocalSync,
  useCatalogSync,
} from "@renderer/lib/sync/catalog-sync";
import { LAST_FULL_PULL_AT_KEY } from "@renderer/lib/local-db/pull";
import { LAST_CASH_LEDGER_PULL_AT_KEY } from "@renderer/lib/local-db/cash-ledger-pull";
import {
  getSyncStatus,
  syncNow,
  useSyncStatus,
} from "@renderer/lib/sync/sync-status";
import { BrandLogo } from "@renderer/components/brand-logo";
import { useAppVersion } from "@renderer/lib/app-version";
import { ConfirmDialog } from "@renderer/components/confirm-dialog";
import { NavDropdownMenuItem } from "@renderer/components/nav-dropdown-menu-item";
import { ImportMasterDataDialog } from "@renderer/features/dashboard/ImportMasterDataDialog";
import { AddTaxonomyDialog } from "@renderer/features/taxonomy/AddTaxonomyDialog";
import type { TaxonomyKind } from "@renderer/lib/app-nav-keyboard";
import { notifyTaxonomyCreated } from "@renderer/lib/taxonomy-created-sync";
import {
  NAV_DROPDOWN_MENUS,
  appNavShortcutLabel,
  visibleNavSections,
  type NavDropdownId,
} from "@renderer/lib/app-nav-keyboard";
import {
  defaultRouteForUser,
  isRouteAllowed,
} from "@renderer/lib/sales-access";
import { afterDialogClosed } from "@renderer/lib/on-dialog-open-change";
import { releaseStuckModalState } from "@renderer/lib/release-stuck-modal-state";
import { TotpEnrollDialog } from "@renderer/features/auth/TotpEnrollDialog";
import {
  canEnrollTotp,
  refreshSupervisorTotpCache,
  totpApi,
} from "@renderer/lib/api/totp";
import { useAppNavKeyboard } from "@renderer/lib/use-app-nav-keyboard";
import { useTillGuardedLogout } from "@renderer/lib/use-till-guarded-logout";
// import { Loader2 } from "lucide-react";

const DEVICE_LABEL: Record<string, string> = {
  unknown: "Device status unknown",
  unbound: "Device not registered",
  pending: "Device awaiting approval",
  trusted: "Device trusted",
  revoked: "Device revoked",
};

function formatLastSyncAt(iso: string): string {
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const now = new Date();
    const sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    return sameDay ? date.toLocaleTimeString() : date.toLocaleString();
  } catch {
    return iso;
  }
}

function signOutButtonLabel(
  signingOut: boolean,
  pending: number,
  syncing: boolean,
): string {
  if (!signingOut) return "Sign out";
  if (pending > 0 || syncing) return "Uploading local changes…";
  return "Signing out…";
}

function navItemClass(active: boolean): string {
  return cn(
    "inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active
      ? "bg-accent text-primary"
      : "text-muted-foreground hover:bg-muted hover:text-foreground",
  );
}

export function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    status,
    user,
    offline,
    deviceState,
    deviceLocked,
    deviceRestoring,
    signingOut,
    signOut,
    retryDeviceRestore,
    retryInitialDeviceSync,
    initialBootstrapIncomplete,
  } = useSession();

  // Activity log: "Ali opened the Tax report page" (important pages only, once per open).
  const lastLoggedPath = useRef<string | null>(null);
  useEffect(() => {
    const page = importantPageName(location.pathname);
    if (!page || !user || lastLoggedPath.current === location.pathname) return;
    lastLoggedPath.current = location.pathname;
    const actorName = user.fullName?.trim() || user.username;
    void logActivityEvent(
      {
        eventType: "page.viewed",
        actorUserId: user.id,
        summary: `${actorName} opened the ${page} page`,
        metadata: { path: location.pathname, app: "desktop" },
      },
      { actorName },
    ).catch(() => undefined);
  }, [location.pathname, user]);
  const sync = useSyncStatus();
  const appVersion = useAppVersion();
  const catalog = useCatalogSync();
  useNotifyError(catalog.error);
  const seenDataVersion = useRef(sync.dataVersion);
  const loginRefresh = useRef<{
    armed: boolean;
    sawSyncing: boolean;
    baseline: string | null;
  } | null>(null);
  const [screenKey, setScreenKey] = useState(0);
  const [loginGate, setLoginGate] = useState(true);
  const [lastFullSync, setLastFullSync] = useState<string | null>(null);
  const { requestLogout, logoutDialogs } = useTillGuardedLogout();
  const permissions = user?.permissions ?? [];
  const sections = useMemo(
    () => visibleNavSections(permissions),
    [permissions],
  );
  const [openNavDropdown, setOpenNavDropdown] = useState<NavDropdownId | null>(
    null,
  );
  const [globalTaxonomyKind, setGlobalTaxonomyKind] =
    useState<TaxonomyKind | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [totpEnrollOpen, setTotpEnrollOpen] = useState(false);
  const [totpResetOpen, setTotpResetOpen] = useState(false);
  const [totpBusy, setTotpBusy] = useState(false);
  const supervisorCapable = user ? canEnrollTotp(user) : false;
  const { activeIndex, setNavRef, handleMenubarKeyDown, onNavFocus } =
    useAppNavKeyboard({
      sections,
      permissions,
      openNavDropdown,
      setOpenNavDropdown,
      onGlobalTaxonomyShortcut: setGlobalTaxonomyKind,
      onUploadOldData: () => setImportOpen(true),
    });

  useEffect(() => {
    releaseStuckModalState({ retry: true });
  }, [location.pathname]);

  useEffect(() => {
    if (sync.dataVersion === seenDataVersion.current) return;
    seenDataVersion.current = sync.dataVersion;
    setScreenKey((key) => key + 1);
  }, [sync.dataVersion]);

  useEffect(() => {
    if (status !== "signed-in") {
      loginRefresh.current = null;
      return;
    }
    if (loginRefresh.current) return;
    loginRefresh.current = {
      armed: true,
      sawSyncing: false,
      baseline: getSyncStatus().lastSyncedAt,
    };
  }, [status]);

  useEffect(() => {
    const pending = loginRefresh.current;
    if (!pending?.armed) return;
    if (deviceRestoring || deviceLocked || catalog.active) return;

    void (async () => {
      const browserOffline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      let bootstrapReady = true;
      if (
        deviceState === "trusted" &&
        !offline &&
        !browserOffline &&
        window.blackbox?.localDb?.getSyncMeta
      ) {
        const [pull, cash] = await Promise.all([
          window.blackbox.localDb.getSyncMeta(LAST_FULL_PULL_AT_KEY),
          window.blackbox.localDb.getSyncMeta(LAST_CASH_LEDGER_PULL_AT_KEY),
        ]);
        bootstrapReady = Boolean(pull && cash);
      }
      if (!bootstrapReady) return;

      if (sync.syncing) {
        pending.sawSyncing = true;
        return;
      }
      if (!pending.sawSyncing) {
        pending.armed = false;
        setLoginGate(false);
        return;
      }
      pending.armed = false;
      if (sync.lastSyncedAt && sync.lastSyncedAt !== pending.baseline) {
        seenDataVersion.current = sync.dataVersion;
        setScreenKey((key) => key + 1);
      }
      setLoginGate(false);
    })();
  }, [
    sync.syncing,
    sync.lastSyncedAt,
    sync.dataVersion,
    deviceRestoring,
    deviceLocked,
    catalog.active,
    deviceState,
    offline,
  ]);

  useEffect(() => {
    if (!loginGate) return;
    const browserOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    if (
      offline ||
      browserOffline ||
      deviceLocked ||
      deviceState === "pending" ||
      deviceState === "unbound" ||
      deviceState === "revoked"
    ) {
      setLoginGate(false);
    }
  }, [loginGate, offline, deviceLocked, deviceState]);

  useEffect(() => {
    if (deviceLocked && location.pathname !== "/") {
      navigate("/", { replace: true });
    }
  }, [deviceLocked, location.pathname, navigate]);

  useEffect(() => {
    if (deviceLocked) return;
    let cancelled = false;
    void window.blackbox?.localDb
      ?.getSyncMeta?.(LAST_FULL_PULL_AT_KEY)
      .then((value) => {
        if (!cancelled) setLastFullSync(value ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [catalog.finishedAt, deviceLocked]);

  useEffect(() => {
    if (!user || offline || !supervisorCapable) return;
    if (sessionStorage.getItem("blackbox.totp.enroll.dismissed") === "1") {
      return;
    }
    void (async () => {
      try {
        const status = await totpApi.status();
        if (!status.enrolled) setTotpEnrollOpen(true);
      } catch {
        /* offline or API unavailable */
      }
    })();
  }, [user, offline, supervisorCapable]);

  useEffect(() => {
    if (!user || offline) return;
    void refreshSupervisorTotpCache();
  }, [user, offline]);

  useEffect(() => {
    if (!isRouteAllowed(location.pathname, permissions)) {
      navigate(defaultRouteForUser(permissions), { replace: true });
    }
  }, [location.pathname, navigate, permissions]);

  function hasOpenModal(): boolean {
    return (
      document.querySelector(
        '[data-slot="dialog-content"][data-state="open"]',
      ) != null ||
      document.querySelector(
        '[data-slot="alert-dialog-content"][data-state="open"]',
      ) != null
    );
  }

  function handleNavDropdownChange(id: NavDropdownId, open: boolean) {
    if (open) {
      setOpenNavDropdown(id);
      return;
    }
    setOpenNavDropdown((current) => (current === id ? null : current));
  }

  const vendorsActive =
    location.pathname.startsWith("/vendors") ||
    location.pathname.startsWith("/vendor-groups");
  const inventoryActive =
    location.pathname.startsWith("/products") ||
    location.pathname.startsWith("/skus") ||
    location.pathname.startsWith("/inventory") ||
    location.pathname.startsWith("/brands") ||
    location.pathname.startsWith("/categories");
  const purchasingActive =
    location.pathname.startsWith("/purchase-orders") ||
    location.pathname.startsWith("/purchasing") ||
    location.pathname.startsWith("/goods-receipts");
  const salesActive = location.pathname.startsWith("/sales");
  const browserOffline =
    typeof navigator !== "undefined" && navigator.onLine === false;
  const showLoginLoader =
    loginGate &&
    !offline &&
    !browserOffline &&
    !deviceLocked &&
    deviceState === "trusted";

  if (deviceLocked) {
    return (
      <div className="bg-background text-foreground flex min-h-screen flex-col">
        <header className="border-border flex items-center justify-between border-b px-8 py-4">
          <span className="flex items-center gap-2 text-sm font-semibold">
            <BrandLogo />
            
          </span>
          <button
            type="button"
            className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-60"
            disabled={signingOut}
            onClick={() => void signOut()}
          >
            {signingOut ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                {signOutButtonLabel(signingOut, sync.pending, sync.syncing)}
              </>
            ) : (
              "Sign out"
            )}
          </button>
        </header>
        <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-6 py-16">
          <h1 className="text-2xl font-semibold tracking-tight">
            {deviceRestoring
              ? deviceState === "trusted" && initialBootstrapIncomplete
                ? "Syncing your data"
                : "Restoring this device"
              : deviceState === "pending"
                ? "Device awaiting approval"
                : catalog.error
                  ? initialBootstrapIncomplete
                    ? "Initial sync did not finish"
                    : "Restore did not finish"
                  : "Device not trusted"}
          </h1>
          <p className="text-muted-foreground mt-3 text-sm leading-6">
            {deviceRestoring
              ? deviceState === "trusted" && initialBootstrapIncomplete
                ? "This device was just trusted. Catalog, cash ledger, and till data are downloading from the cloud before you can work here."
                : "This device is trusted again. Its previous local data was erased, and a fresh copy is downloading from the cloud."
              : deviceState === "pending"
                ? "An owner must trust this device in admin before you can work here. This app checks every few seconds and unlocks automatically when the device is trusted."
                : deviceState === "trusted"
                  ? "The download did not finish. Retry when you have a stable connection."
                  : "This device was marked untrusted. Its local data has been erased, and sales or other work stay unavailable until an owner trusts it again."}
          </p>
          {deviceRestoring && catalog.message ? (
            <p className="mt-4 text-sm">{catalog.message}</p>
          ) : null}
          {catalog.error ? (
            <div className="mt-4 space-y-3">
              <p className="text-destructive text-sm">{catalog.error}</p>
              <button
                type="button"
                className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-full px-4 py-2 text-sm font-medium"
                onClick={() =>
                  void (initialBootstrapIncomplete
                    ? retryInitialDeviceSync()
                    : retryDeviceRestore())
                }
              >
                {initialBootstrapIncomplete ? "Retry sync" : "Retry restore"}
              </button>
            </div>
          ) : null}
        </main>
      </div>
    );
  }

  return (
    <div className="bb-shell bg-background text-foreground flex h-screen flex-col overflow-hidden">
      <header className="border-border bg-card z-10 shrink-0 border-b">
        <div className="mx-auto flex min-h-14 w-full max-w-none items-center gap-6 px-8 py-2 lg:px-10">
          <Link
            to="/"
            className="flex items-center gap-2 text-lg font-semibold tracking-tight"
          >
            <BrandLogo />
          </Link>
          <nav
            role="menubar"
            aria-label="Main"
            className="flex items-center gap-1"
            onKeyDown={handleMenubarKeyDown}
          >
            {sections.map((section, index) => {
              if (section.kind === "link") {
                const active =
                  section.id === "dashboard"
                    ? location.pathname === "/"
                    : section.id === "sale"
                      ? salesActive
                      : location.pathname.startsWith(section.to);
                return (
                  <NavLink
                    key={section.id}
                    ref={setNavRef(index)}
                    to={section.to}
                    end={section.id === "dashboard"}
                    role="menuitem"
                    tabIndex={activeIndex === index ? 0 : -1}
                    aria-keyshortcuts={appNavShortcutLabel(section.shortcut)}
                    title={`${section.label} (${appNavShortcutLabel(section.shortcut)})`}
                    onFocus={() => onNavFocus(index)}
                    className={({ isActive }) =>
                      navItemClass(isActive || active)
                    }
                  >
                    {section.label}
                  </NavLink>
                );
              }

              const dropdownActive =
                section.dropdownId === "inventory"
                  ? inventoryActive
                  : section.dropdownId === "purchasing"
                    ? purchasingActive
                    : vendorsActive;

              return (
                <DropdownMenu
                  key={section.id}
                  open={openNavDropdown === section.dropdownId}
                  onOpenChange={(open) =>
                    handleNavDropdownChange(section.dropdownId, open)
                  }
                >
                  <DropdownMenuTrigger
                    ref={setNavRef(index)}
                    role="menuitem"
                    tabIndex={activeIndex === index ? 0 : -1}
                    aria-keyshortcuts={appNavShortcutLabel(
                      section.shortcut,
                      "requireCtrl" in section ? section.requireCtrl : false,
                    )}
                    title={`${section.label} (${appNavShortcutLabel(
                      section.shortcut,
                      "requireCtrl" in section ? section.requireCtrl : false,
                    )})`}
                    onFocus={() => onNavFocus(index)}
                    className={navItemClass(dropdownActive)}
                  >
                    {section.label}
                    <span className="text-[10px] opacity-70" aria-hidden>
                      ▼
                    </span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {NAV_DROPDOWN_MENUS[section.dropdownId].map(
                      (item, menuIndex) => (
                        <NavDropdownMenuItem
                          key={item.to ?? item.action ?? item.label}
                          index={menuIndex}
                          label={item.label}
                          onSelect={() => {
                            if (item.action === "upload-old-data") {
                              setImportOpen(true);
                              return;
                            }
                            if (item.to) navigate(item.to);
                          }}
                        />
                      ),
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-3">
            {/* <button
              type="button"
              onClick={() => void syncNow()}
              disabled={sync.syncing}
              className={cn(
                "rounded-xl px-2.5 py-1 text-xs font-medium transition-colors",
                sync.lastError
                  ? "text-destructive hover:bg-destructive/10"
                  : "text-muted-foreground hover:bg-muted",
              )}
              title={sync.lastError ?? "Sync pending changes now"}
            >
              {sync.syncing
                ? "Syncing…"
                : sync.lastError
                  ? `Sync issue${sync.pending ? ` · ${sync.pending} queued` : ""}`
                  : sync.pending
                    ? `${sync.pending} queued`
                    : "Sync"}
            </button> */}
            <div className="flex flex-col items-end">
            <DropdownMenu>
              <DropdownMenuTrigger className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-xl px-3 py-1.5 text-sm font-medium transition-colors">
                {user?.fullName ?? user?.username ?? "Account"}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <div className="px-2 py-1.5 text-xs">
                  <p className="font-medium">{user?.email ?? "Offline session"}</p>
                  <p className="text-muted-foreground mt-1">
                    {DEVICE_LABEL[deviceState] ?? DEVICE_LABEL.unknown}
                    {offline ? " · working offline" : ""}
                  </p>
                  {appVersion ? (
                    <p className="text-muted-foreground mt-1 tabular-nums">
                      v{appVersion}
                    </p>
                  ) : null}
                </div>
                <DropdownMenuSeparator />
                {supervisorCapable && !offline ? (
                  <>
                    <DropdownMenuItem
                      onSelect={() => setTotpEnrollOpen(true)}
                    >
                      Set up authentication code
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setTotpResetOpen(true)}>
                      Reset authentication code
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                ) : null}
                <DropdownMenuItem
                  disabled={sync.syncing}
                  variant={sync.lastError ? "destructive" : "default"}
                  title={sync.lastError ?? "Sync pending changes now"}
                  onSelect={() => void syncNow()}
                >
                  {sync.syncing
                    ? "Syncing…"
                    : sync.lastError
                      ? `Sync issue${sync.pending ? ` · ${sync.pending} queued` : ""}`
                      : sync.pending
                        ? `${sync.pending} queued`
                        : "Sync now"}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void requestLogout()}>
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {catalog.active && catalog.message ? (
              <p className="text-muted-foreground px-3 text-xs">
                {catalog.message}
              </p>
            ) : sync.lastSyncedAt || lastFullSync ? (
              <p className="text-muted-foreground flex items-center gap-1.5 px-3 text-xs">
                <RefreshCw
                  aria-hidden
                  className={cn(
                    "size-3 shrink-0",
                    sync.syncing && "animate-spin",
                  )}
                />
                {sync.lastSyncedAt
                  ? `Last sync ${formatLastSyncAt(sync.lastSyncedAt)}`
                  : `Last full sync ${formatLastSyncAt(lastFullSync!)}`}
              </p>
            ) : null}
            </div>
          </div>
        </div>
      </header>
      <main
        className="mx-auto min-h-0 w-full max-w-none flex-1 overflow-y-auto px-8 py-5 lg:px-10"
        data-enter-nav=""
        onKeyDown={handleEnterNavKeyDown}
        onMouseDown={() => {
          if (!hasOpenModal()) afterDialogClosed();
        }}
      >
        <Outlet key={screenKey} />
      </main>

      {showLoginLoader ? (
        <div
          className="bg-background/80 fixed inset-0 z-50 flex items-center justify-center"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-3 text-sm">
            <Loader2 className="size-5 animate-spin" />
            Syncing your data…
          </div>
        </div>
      ) : null}

      {logoutDialogs}

      {globalTaxonomyKind ? (
        <AddTaxonomyDialog
          open
          kind={globalTaxonomyKind}
          returnFocusTo={
            globalTaxonomyKind === "brand"
              ? "brand"
              : globalTaxonomyKind === "category"
                ? "category"
                : globalTaxonomyKind === "vendor_group"
                  ? "group"
                  : undefined
          }
          onClose={() => setGlobalTaxonomyKind(null)}
          onCreated={(row) => {
            notifyTaxonomyCreated({ kind: globalTaxonomyKind, row });
            setGlobalTaxonomyKind(null);
          }}
        />
      ) : null}

      <ImportMasterDataDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={(imported) => {
          enqueueMasterDataLocalSync(imported.files.map((file) => file.file));
        }}
      />

      <TotpEnrollDialog
        open={totpEnrollOpen}
        onOpenChange={(open) => {
          setTotpEnrollOpen(open);
          if (!open) {
            sessionStorage.setItem("blackbox.totp.enroll.dismissed", "1");
          }
        }}
        onEnrolled={() => {
          sessionStorage.removeItem("blackbox.totp.enroll.dismissed");
        }}
      />

      <ConfirmDialog
        open={totpResetOpen}
        onOpenChange={setTotpResetOpen}
        title="Reset authentication code?"
        description="Existing authentication codes will stop working on this device until you scan a new QR code."
        confirmLabel="Reset authentication code"
        loading={totpBusy}
        onConfirm={async () => {
          setTotpBusy(true);
          try {
            await totpApi.resetSelf();
            await window.blackbox?.totp?.replaceSupervisorCache([]);
            setTotpResetOpen(false);
            setTotpEnrollOpen(true);
          } finally {
            setTotpBusy(false);
          }
        }}
      />
    </div>
  );
}
