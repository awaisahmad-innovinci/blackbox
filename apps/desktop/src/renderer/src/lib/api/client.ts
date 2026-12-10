import type { AuthResponse } from "@blackbox/shared";
import {
  isDeviceRevokedMessage,
  notifyDeviceRevoked,
} from "@renderer/lib/session/device-lock";
import { applySessionUserFromRefresh } from "@renderer/lib/session/session-user-refresh";
import {
  clearSessionAndNotify,
  getAccessToken,
  getRefreshToken,
  setAuthTokens,
} from "./session";

const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(
  /\/$/,
  "",
);

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const DEFAULT_TIMEOUT_MS = 20_000;
const REFRESH_TIMEOUT_MS = 15_000;

export function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

export function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError || isTimeoutError(error);
}

/** Electron wraps errors thrown in the main process; strip that so users see only the real message. */
export function normalizeIpcErrorMessage(message: string): string {
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

export function getApiErrorMessage(
  error: unknown,
  fallback: string,
): string {
  if (error instanceof ApiError) {
    if (
      error.status === 401 &&
      error.message !== "Invalid credentials" &&
      error.message.length > 0
    ) {
      return error.message;
    }
    if (error.status === 401) {
      return "Invalid username or password.";
    }
    if (error.status === 403) return error.message;
    if (error.status === 409) return error.message;
    if (error.status === 400 || error.status === 422) {
      return `Please check the form: ${error.message}`;
    }
    if (error.status >= 400 && error.status < 500) return error.message;
    return `The server could not complete the request. ${error.message}`;
  }
  if (isTimeoutError(error)) {
    return "The server took too long to respond. Your internet connection may be slow — please try again.";
  }
  if (error instanceof TypeError) {
    return "Cannot reach the Blackbox API. Check your internet connection or API server and try again.";
  }
  return error instanceof Error && error.message
    ? normalizeIpcErrorMessage(error.message)
    : fallback;
}

/**
 * Sends an API request. Uses the Electron main-process bridge when available (JSON bodies only),
 * which avoids renderer-only Chromium network failures; otherwise falls back to `fetch`.
 */
async function networkFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const bridge = typeof window !== "undefined" ? window.blackbox?.api : undefined;
  const body = init.body;
  if (!bridge || (body != null && typeof body !== "string")) {
    return fetch(url, init);
  }

  const signal = init.signal ?? undefined;
  if (signal?.aborted) throw signal.reason;

  const headers = Object.fromEntries(new Headers(init.headers ?? {}).entries());
  const pending = bridge.request({
    url,
    method: (init.method ?? "GET").toUpperCase(),
    headers,
    body: typeof body === "string" ? body : undefined,
    timeoutMs,
  });
  const abortable = signal
    ? new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      })
    : null;
  const result = await (abortable ? Promise.race([pending, abortable]) : pending);

  if ("networkError" in result) {
    throw new TypeError(result.networkError);
  }
  const noBody =
    result.status === 204 || result.status === 205 || result.status === 304;
  return new Response(noBody ? null : result.body, {
    status: result.status,
    statusText: result.statusText,
    headers: result.headers,
  });
}

type ApiFetchOptions = RequestInit & {
  /** Skip the Authorization header and 401 refresh (login / refresh calls). */
  skipAuth?: boolean;
  /** Internal: prevents a refresh loop on the retried request. */
  isRetry?: boolean;
  /** Override request timeout in milliseconds (default 20s). */
  timeoutMs?: number;
};

type RefreshOutcome = "ok" | "unauthorized" | "network-error";

let refreshInFlight: Promise<RefreshOutcome> | null = null;

function buildFetchSignal(
  callerSignal: AbortSignal | null | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!callerSignal) return timeoutSignal;
  return typeof AbortSignal.any === "function"
    ? AbortSignal.any([callerSignal, timeoutSignal])
    : callerSignal;
}

function canRetryOnNetworkBlip(path: string, method?: string): boolean {
  const upper = (method ?? "GET").toUpperCase();
  return upper === "GET" || upper === "HEAD" || path === "/auth/login";
}

/**
 * Single-flight refresh so concurrent 401s trigger one rotation.
 * The API rotates the refresh token, so parallel calls would revoke each other.
 */
export async function refreshAccessToken(): Promise<RefreshOutcome> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async (): Promise<RefreshOutcome> => {
    const refreshToken = getRefreshToken();
    if (!refreshToken || !API_URL) return "unauthorized";
    try {
      const res = await networkFetch(
        `${API_URL}/auth/refresh`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ refreshToken }),
          signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
        },
        REFRESH_TIMEOUT_MS,
      );
      if (res.status === 401 || res.status === 403) return "unauthorized";
      if (!res.ok) return "network-error";
      const body = (await res.json()) as AuthResponse;
      if (!body.tokens?.accessToken || !body.tokens.refreshToken) {
        return "unauthorized";
      }
      setAuthTokens(body.tokens.accessToken, body.tokens.refreshToken);
      if (body.user) {
        applySessionUserFromRefresh(body.user);
      }
      return "ok";
    } catch {
      return "network-error";
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function apiFetch<T>(
  path: string,
  init?: ApiFetchOptions,
): Promise<T> {
  if (!API_URL) {
    throw new Error("VITE_API_URL is not configured");
  }

  const { skipAuth, isRetry, timeoutMs, signal: callerSignal, ...rest } =
    init ?? {};
  const token = skipAuth ? null : getAccessToken();
  const effectiveTimeout = timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxAttempts = canRetryOnNetworkBlip(path, rest.method) ? 2 : 1;

  let res: Response | null = null;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      res = await networkFetch(
        `${API_URL}${path}`,
        {
          ...rest,
          signal: buildFetchSignal(callerSignal, effectiveTimeout),
          headers: {
            Accept: "application/json",
            ...(init?.body && !(init.body instanceof FormData)
              ? { "Content-Type": "application/json" }
              : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...init?.headers,
          },
        },
        effectiveTimeout,
      );
      break;
    } catch (error: unknown) {
      lastError = error;
      if (attempt < maxAttempts && isNetworkError(error) && !callerSignal?.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }
      throw error;
    }
  }
  if (!res) throw lastError;

  if (!res.ok) {
    let message = res.statusText || `HTTP ${res.status}`;
    let details: unknown;
    try {
      const body = (await res.json()) as {
        message?: string | string[];
        errors?: unknown;
      };
      if (typeof body.message === "string") message = body.message;
      else if (Array.isArray(body.message)) message = body.message.join(", ");
      details = body.errors;
    } catch {
      /* ignore */
    }
    if (res.status === 401 && !skipAuth && isDeviceRevokedMessage(message)) {
      notifyDeviceRevoked();
      throw new ApiError(message, 401, details);
    }
    if (res.status === 401 && !skipAuth && !isRetry && getRefreshToken()) {
      const outcome = await refreshAccessToken();
      if (outcome === "ok") {
        return apiFetch<T>(path, { ...init, isRetry: true });
      }
      if (outcome === "network-error") {
        throw new TypeError("Failed to refresh session due to network error");
      }
      clearSessionAndNotify();
      throw new ApiError("Session expired", 401);
    }
    if (res.status === 401 && !skipAuth) {
      clearSessionAndNotify();
    }
    throw new ApiError(message, res.status, details);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}
