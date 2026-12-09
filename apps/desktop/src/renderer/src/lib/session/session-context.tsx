import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AuthUser } from "@blackbox/shared";
import {
  acknowledgeLocalWipe,
  desktopLogin,
  desktopLogout,
  fetchCurrentDevice,
  fetchCurrentUser,
  restoreDesktopSession,
  type CurrentDevice,
} from "@renderer/lib/api/auth";
import { ApiError, isNetworkError } from "@renderer/lib/api/client";
import {
  awaitFirstTrustBootstrap,
  startForcedFullSync,
} from "@renderer/lib/sync/catalog-sync";
import { runIncrementalSync } from "@renderer/lib/api/sync";
import { bumpDataVersion } from "@renderer/lib/sync/sync-status";
import {
  isDeviceRevokedMessage,
  setOnDeviceRevoked,
} from "./device-lock";
import { writeCachedDeviceCode } from "@renderer/lib/device-code";
import { getTillLogoutBlockMessage } from "@renderer/lib/local-db/till-source";
import { setOnSessionCleared } from "@renderer/lib/api/session";
import { setLocalWritesBlocked } from "@renderer/lib/local-db/local-write";
import { startAutoSync, stopAutoSync } from "@renderer/lib/sync/auto-sync";
import {
  drainOutboxBeforeLogout,
  refreshPendingCount,
} from "@renderer/lib/sync/sync-status";
import { refreshSupervisorTotpCache } from "@renderer/lib/api/totp";
import {
  clearCashierOpenSaleState,
} from "@renderer/lib/open-sale";
import { clearStashedNewSale } from "@renderer/lib/open-sale-stash";
import {
  registerSessionUserRefresh,
  refreshSessionUserFromApi,
} from "./session-user-refresh";
import {
  SessionContext,
  type DeviceState,
  type SessionStatus,
  type SessionValue,
} from "./context";

const CACHED_USER_KEY = "blackbox.user";
const DEVICE_POLL_MS = 15_000;

function readCachedUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

function writeCachedUser(user: AuthUser | null): void {
  try {
    if (user) localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(CACHED_USER_KEY);
  } catch {
    /* storage unavailable */
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [offline, setOffline] = useState(false);
  const [deviceState, setDeviceState] = useState<DeviceState>("unknown");
  const [deviceLocked, setDeviceLocked] = useState(false);
  const [deviceRestoring, setDeviceRestoring] = useState(false);
  const [initialBootstrapIncomplete, setInitialBootstrapIncomplete] =
    useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const mounted = useRef(true);
  const offlineRef = useRef(false);
  const deviceStateRef = useRef<DeviceState>("unknown");
  const holdingRef = useRef(false);
  const wipedRef = useRef(false);
  const restoreRef = useRef<Promise<void> | null>(null);
  const deviceEpoch = useRef(0);
  const refreshInFlight = useRef(false);
  const pendingLockRef = useRef(false);
  const needsInitialBootstrapRef = useRef(false);
  const initialBootstrapRef = useRef<Promise<void> | null>(null);
  offlineRef.current = offline;
  deviceStateRef.current = deviceState;

  const applyDeviceState = useCallback((next: DeviceState) => {
    if (holdingRef.current || next === "revoked") {
      setLocalWritesBlocked("revoked");
    } else if (next === "pending") {
      setLocalWritesBlocked("pending");
    } else {
      setLocalWritesBlocked("none");
    }
    if (mounted.current) setDeviceState(next);
  }, []);

  const wipeLocalData = useCallback(async () => {
    if (wipedRef.current) return;
    wipedRef.current = true;
    holdingRef.current = true;
    setDeviceLocked(true);
    setLocalWritesBlocked("revoked");
    stopAutoSync();
    await window.blackbox?.localDb?.wipe?.();
  }, []);

  const restoreAfterTrust = useCallback(async () => {
    if (restoreRef.current) return restoreRef.current;
    const run = (async () => {
      setDeviceRestoring(true);
      setDeviceLocked(true);
      try {
        await window.blackbox?.localDb?.reopen?.();
        await startForcedFullSync();
        await acknowledgeLocalWipe();
        await runIncrementalSync();
        bumpDataVersion();
        wipedRef.current = false;
        holdingRef.current = false;
        setLocalWritesBlocked("none");
        setDeviceLocked(false);
        setDeviceRestoring(false);
        if (mounted.current) applyDeviceState("trusted");
      } catch (error: unknown) {
        setDeviceRestoring(false);
        throw error;
      }
    })();
    restoreRef.current = run.finally(() => {
      restoreRef.current = null;
    });
    return restoreRef.current;
  }, [applyDeviceState]);

  const runInitialBootstrapAfterTrust = useCallback(async () => {
    if (initialBootstrapRef.current) return initialBootstrapRef.current;
    const run = (async () => {
      setDeviceLocked(true);
      setDeviceRestoring(true);
      if (mounted.current) applyDeviceState("trusted");
      try {
        await awaitFirstTrustBootstrap();
        await runIncrementalSync();
        bumpDataVersion();
        needsInitialBootstrapRef.current = false;
        setInitialBootstrapIncomplete(false);
        setLocalWritesBlocked("none");
        setDeviceLocked(false);
        setDeviceRestoring(false);
      } catch {
        setDeviceRestoring(false);
        setInitialBootstrapIncomplete(true);
        throw new Error(
          "Could not finish downloading data. Check your connection and try again.",
        );
      }
    })();
    initialBootstrapRef.current = run.finally(() => {
      initialBootstrapRef.current = null;
    });
    return initialBootstrapRef.current;
  }, [applyDeviceState]);

  const applyRemoteDevice = useCallback(
    async (device: CurrentDevice) => {
      writeCachedDeviceCode(device?.code ?? null);
      const revoked = device?.status === "revoked";
      const mustWipe = revoked || device?.wipeLocalData === true;
      if (!device) {
        holdingRef.current = false;
        wipedRef.current = false;
        pendingLockRef.current = false;
        needsInitialBootstrapRef.current = false;
        setInitialBootstrapIncomplete(false);
        setDeviceLocked(false);
        setDeviceRestoring(false);
        applyDeviceState("unbound");
        return;
      }
      if (device.status === "pending") {
        holdingRef.current = false;
        wipedRef.current = false;
        pendingLockRef.current = true;
        needsInitialBootstrapRef.current = true;
        setInitialBootstrapIncomplete(true);
        setDeviceLocked(true);
        setDeviceRestoring(false);
        applyDeviceState("pending");
        return;
      }
      if (!mustWipe) {
        holdingRef.current = false;
        wipedRef.current = false;
        pendingLockRef.current = false;
        if (needsInitialBootstrapRef.current) {
          try {
            await runInitialBootstrapAfterTrust();
          } catch {
            /* stay locked until bootstrap succeeds */
          }
        } else {
          setDeviceLocked(false);
          setDeviceRestoring(false);
          applyDeviceState("trusted");
        }
        return;
      }
      await wipeLocalData();
      if (revoked) {
        if (mounted.current) applyDeviceState("revoked");
        return;
      }
      if (mounted.current) applyDeviceState("trusted");
      await restoreAfterTrust();
    },
    [applyDeviceState, restoreAfterTrust, runInitialBootstrapAfterTrust, wipeLocalData],
  );

  const refreshDeviceState = useCallback(async () => {
    const epoch = ++deviceEpoch.current;
    const identity = await window.blackbox?.identity?.get();
    if (epoch !== deviceEpoch.current) return;
    if (!identity) {
      holdingRef.current = false;
      setDeviceLocked(false);
      applyDeviceState("unbound");
      return;
    }
    try {
      const device = await fetchCurrentDevice();
      if (epoch !== deviceEpoch.current) return;
      if (offlineRef.current && mounted.current) {
        setOffline(false);
        void fetchCurrentUser()
          .then((freshUser) => {
            if (!mounted.current) return;
            writeCachedUser(freshUser);
            setUser(freshUser);
            void refreshSupervisorTotpCache();
          })
          .catch(() => undefined);
      }
      await applyRemoteDevice(device);
    } catch (error: unknown) {
      if (epoch !== deviceEpoch.current) return;
      if (isDeviceRevokedMessage(error)) {
        await wipeLocalData();
        if (mounted.current) applyDeviceState("revoked");
        return;
      }
      const isTransient =
        isNetworkError(error) ||
        (error instanceof ApiError && error.status >= 500);
      if (isTransient && deviceStateRef.current === "trusted") {
        // Keep the device trusted across transient network/API blips so auto-sync
        // continues backing off and retrying instead of shutting down.
        return;
      }
      if (!holdingRef.current && mounted.current) applyDeviceState("unknown");
    }
  }, [applyDeviceState, applyRemoteDevice, wipeLocalData]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const applySessionUser = useCallback((next: AuthUser) => {
    writeCachedUser(next);
    if (mounted.current) {
      setUser(next);
      setOffline(false);
    }
  }, []);

  useEffect(() => {
    registerSessionUserRefresh({
      applyUser: applySessionUser,
      isOffline: () => offlineRef.current,
    });
    return () => registerSessionUserRefresh(null);
  }, [applySessionUser]);

  useEffect(() => {
    setOnSessionCleared(() => {
      writeCachedUser(null);
      holdingRef.current = false;
      wipedRef.current = false;
      pendingLockRef.current = false;
      needsInitialBootstrapRef.current = false;
      setInitialBootstrapIncomplete(false);
      setLocalWritesBlocked("none");
      setDeviceLocked(false);
      setDeviceRestoring(false);
      setUser(null);
      setStatus("signed-out");
      setDeviceState("unknown");
    });
    return () => setOnSessionCleared(null);
  }, []);

  useEffect(() => {
    setOnDeviceRevoked(() => {
      if (refreshInFlight.current) return;
      refreshInFlight.current = true;
      void refreshDeviceState().finally(() => {
        refreshInFlight.current = false;
      });
    });
    return () => setOnDeviceRevoked(null);
  }, [refreshDeviceState]);

  useEffect(() => {
    void (async () => {
      const result = await restoreDesktopSession();
      if (!mounted.current) return;
      if (result.status === "signed-in") {
        writeCachedUser(result.user);
        setUser(result.user);
        setOffline(false);
        setStatus("signed-in");
        void refreshSupervisorTotpCache();
      } else if (result.status === "offline") {
        setUser(readCachedUser());
        setOffline(true);
        setStatus("signed-in");
      } else {
        writeCachedUser(null);
        setUser(null);
        setStatus("signed-out");
      }
      await refreshDeviceState();
      await refreshPendingCount().catch(() => undefined);
    })();
  }, [refreshDeviceState]);

  useEffect(() => {
    if (status !== "signed-in" || deviceState !== "trusted" || deviceLocked) {
      stopAutoSync();
      return;
    }
    startAutoSync();
    return () => stopAutoSync();
  }, [status, deviceState, deviceLocked]);

  // Trust and revoke happen in the web admin, and offline startups must recover
  // automatically once the API becomes reachable, so keep polling while signed in.
  useEffect(() => {
    if (status !== "signed-in") return;
    const timer = setInterval(() => {
      void refreshDeviceState();
    }, DEVICE_POLL_MS);
    const onFocus = () => {
      void refreshDeviceState();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
    };
  }, [status, refreshDeviceState]);

  const signIn = useCallback(
    async (identifier: string, password: string) => {
      const result = await desktopLogin(identifier, password);
      writeCachedUser(result.user);
      setUser(result.user);
      setOffline(false);
      window.location.hash = "#/";
      setStatus("signed-in");
      await refreshDeviceState();
      void refreshSupervisorTotpCache();
    },
    [refreshDeviceState],
  );

  const refreshSessionUser = useCallback(async () => {
    await refreshSessionUserFromApi();
  }, []);

  const retryDeviceRestore = useCallback(async () => {
    await restoreAfterTrust();
  }, [restoreAfterTrust]);

  const retryInitialDeviceSync = useCallback(async () => {
    await runInitialBootstrapAfterTrust();
  }, [runInitialBootstrapAfterTrust]);

  const signOut = useCallback(async () => {
    setSigningOut(true);
    const skipLocalDb =
      holdingRef.current ||
      deviceState === "revoked" ||
      deviceLocked;
    const skipUpload = deviceLocked || deviceState === "revoked";
    try {
      if (user && !skipLocalDb) {
        const block = await getTillLogoutBlockMessage({
          userId: user.id,
          permissions: user.permissions ?? [],
        }).catch(() => null);
        if (block) throw new Error(block);
      }
      if (user?.id && !skipLocalDb) {
        await clearCashierOpenSaleState(user.id).catch(() => undefined);
      }
      clearStashedNewSale();

      if (!skipUpload) {
        const pending = (await window.blackbox?.sync?.pendingCount()) ?? 0;
        const browserOffline =
          typeof navigator !== "undefined" && navigator.onLine === false;
        if (pending > 0 && browserOffline) {
          throw new Error(
            "You're offline. Connect to the internet so this device can upload its changes, then sign out.",
          );
        }
        if (
          pending > 0 &&
          (deviceState === "pending" || deviceState === "unbound")
        ) {
          throw new Error(
            "This device is not approved yet, so changes cannot upload. Stay signed in until an admin trusts it.",
          );
        }
        if (pending > 0) {
          const resumeAutoSync = deviceState === "trusted" && !deviceLocked;
          if (resumeAutoSync) stopAutoSync();
          try {
            await drainOutboxBeforeLogout();
          } catch (error: unknown) {
            if (resumeAutoSync) startAutoSync();
            throw error instanceof Error
              ? error
              : new Error(
                  "Some changes could not be uploaded. Stay signed in and try again.",
                );
          }
        }
      }

      await desktopLogout();
      writeCachedDeviceCode(null);
      writeCachedUser(null);
      holdingRef.current = false;
      wipedRef.current = false;
      pendingLockRef.current = false;
      needsInitialBootstrapRef.current = false;
      setInitialBootstrapIncomplete(false);
      setLocalWritesBlocked("none");
      setDeviceLocked(false);
      setDeviceRestoring(false);
      setUser(null);
      setOffline(false);
      setDeviceState("unknown");
      setStatus("signed-out");
    } finally {
      setSigningOut(false);
    }
  }, [user, deviceLocked, deviceState]);

  const value = useMemo<SessionValue>(
    () => ({
      status,
      user,
      offline,
      deviceState,
      deviceLocked,
      deviceRestoring,
      initialBootstrapIncomplete,
      signingOut,
      signIn,
      signOut,
      refreshDeviceState,
      refreshSessionUser,
      retryDeviceRestore,
      retryInitialDeviceSync,
    }),
    [
      status,
      user,
      offline,
      deviceState,
      deviceLocked,
      deviceRestoring,
      initialBootstrapIncomplete,
      signingOut,
      signIn,
      signOut,
      refreshDeviceState,
      refreshSessionUser,
      retryDeviceRestore,
      retryInitialDeviceSync,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}
