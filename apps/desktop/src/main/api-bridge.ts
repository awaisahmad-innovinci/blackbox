import { ipcMain, session } from "electron";

/**
 * Main-process HTTP bridge for the Blackbox API.
 *
 * The renderer's `fetch` goes through Chromium's network stack, which fails on some networks
 * (ERR_CONNECTION_RESET) even when Chrome and curl succeed. Node's `fetch` in the main process
 * uses a separate stack (undici + getaddrinfo, honoring dns ipv4first), so the renderer sends
 * API requests here through IPC when available.
 */

export type ApiBridgeRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
};

export type ApiBridgeResponse =
  | {
      networkError: string;
    }
  | {
      status: number;
      statusText: string;
      headers: Record<string, string>;
      body: string;
    };

function apiBaseUrl(): string {
  return (import.meta.env.VITE_API_URL ?? "").trim().replace(/\/$/, "");
}

function describeFetchError(error: unknown): string {
  const cause = (error as { cause?: { code?: string } } | null)?.cause;
  const code = cause?.code ? ` (${cause.code})` : "";
  console.error(`[api-bridge] request failed${code}`, error);
  return "Failed to fetch";
}

export function registerApiBridgeIpc(): void {
  ipcMain.handle(
    "api:request",
    async (_event, request: ApiBridgeRequest): Promise<ApiBridgeResponse> => {
      const base = apiBaseUrl();
      if (!base || !request.url.startsWith(`${base}/`)) {
        return { networkError: "Request blocked: URL is not the configured API" };
      }
      try {
        const res = await fetch(request.url, {
          method: request.method,
          headers: request.headers,
          body: request.body,
          signal: AbortSignal.timeout(request.timeoutMs),
        });
        const headers: Record<string, string> = {};
        res.headers.forEach((value, key) => {
          headers[key] = value;
        });
        return {
          status: res.status,
          statusText: res.statusText,
          headers,
          body: await res.text(),
        };
      } catch (error: unknown) {
        return { networkError: describeFetchError(error) };
      }
    },
  );
}

/** Logs Chromium-level network failures for API requests so the exact net::ERR_* code is visible. */
export function logRendererApiNetErrors(): void {
  const base = apiBaseUrl();
  if (!base) return;
  session.defaultSession.webRequest.onErrorOccurred(
    { urls: [`${base}/*`] },
    (details) => {
      console.error(
        `[api-net] renderer request failed: ${details.error} ${details.method} ${details.url}`,
      );
    },
  );
}
