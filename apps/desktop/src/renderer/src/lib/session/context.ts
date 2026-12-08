import { createContext, useContext } from "react";
import type { AuthUser } from "@blackbox/shared";

export type SessionStatus = "loading" | "signed-out" | "signed-in";

/** `unbound` means this machine has no device row yet (never signed in). */
export type DeviceState =
  | "unknown"
  | "unbound"
  | "pending"
  | "trusted"
  | "revoked";

export type SessionValue = {
  status: SessionStatus;
  user: AuthUser | null;
  /** True when the session was restored from cache without reaching the API. */
  offline: boolean;
  deviceState: DeviceState;
  /** Pending approval, revoked, or trusted again and still downloading a fresh database. */
  deviceLocked: boolean;
  /** True while the fresh database is downloading after the device is trusted again. */
  deviceRestoring: boolean;
  /** True when first-trust catalog + cash ledger bootstrap has not completed yet. */
  initialBootstrapIncomplete: boolean;
  /** True while sign-out is in progress (e.g. clearing session on a revoked device). */
  signingOut: boolean;
  signIn: (identifier: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshDeviceState: () => Promise<void>;
  refreshSessionUser: () => Promise<void>;
  /** Re-run post-revoke download while the shell is locked after a failed restore. */
  retryDeviceRestore: () => Promise<void>;
  /** Re-run first-trust catalog + cash ledger download after a failed attempt. */
  retryInitialDeviceSync: () => Promise<void>;
};

export const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error("useSession must be used inside SessionProvider");
  }
  return value;
}
