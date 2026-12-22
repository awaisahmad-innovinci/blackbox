import Database from "better-sqlite3";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import { sqlitePathFor, readIdentity } from "./identity";
import {
  LEGACY_DEMO_STORE_TENANT_ID,
  syncCurrentTenantFromIdentity,
} from "./current-tenant";
import { runLocalMigrations } from "./migrations";
import { resetStalePushing } from "./outbox-local";

export const WIPED_DB_MESSAGE =
  "Local data was erased because this device is not trusted";

const LOCAL_DB_NOT_INITIALIZED = "Local SQLite database is not initialized";
const DEVICE_IDENTITY_NOT_BOUND = "Device identity is not bound";

export function isLocalDbUnavailable(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg === WIPED_DB_MESSAGE ||
    msg === LOCAL_DB_NOT_INITIALIZED ||
    msg === DEVICE_IDENTITY_NOT_BOUND ||
    msg.includes("Local data was erased") ||
    msg.includes("Device identity is not bound")
  );
}

export type LocalDbStatus =
  | {
      connected: true;
      path: string;
      migrationsApplied: number;
      latestMigration: string | null;
    }
  | {
      connected: false;
      path: string | null;
      error: string;
    };

const INIT_MAX_ATTEMPTS = 5;
const INIT_BACKOFF_MS = [500, 1000, 1500, 2000, 2000];

let db: Database.Database | null = null;
let dbPath: string | null = null;
let initError: string | null = null;
let lazyRecoveryAttempted = false;
/** While set, the database stays closed so a revoked device cannot read or write it. */
let holdClosed = false;

function isSqliteBusy(err: unknown): boolean {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: string }).code;
    return code === "SQLITE_BUSY" || code === "SQLITE_LOCKED";
  }
  const message = err instanceof Error ? err.message : String(err);
  return message.includes("database is locked");
}

function sleepMs(ms: number): void {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    /* sync wait for init retry */
  }
}

function openLocalDbConnection(path: string): Database.Database {
  const conn = new Database(path);
  conn.pragma("busy_timeout = 5000");
  conn.pragma("journal_mode = WAL");
  conn.pragma("foreign_keys = ON");
  return conn;
}

/** Drop the pre-auth legacy SQLite file; data now lives under tenants/<id>/devices/. */
function removeLegacyRootSqlite(): void {
  const root = join(app.getPath("userData"), "blackbox-local.sqlite");
  for (const file of [root, `${root}-wal`, `${root}-shm`]) {
    if (!existsSync(file)) continue;
    try {
      rmSync(file, { force: true });
    } catch {
      /* already gone */
    }
  }
}

/**
 * One-shot: rows written under the old hard-coded demo tenant become visible
 * under the bound tenant without wiping local / pending outbox data.
 */
function retagLegacyDemoTenantRows(
  conn: Database.Database,
  tenantId: string,
): void {
  if (tenantId === LEGACY_DEMO_STORE_TENANT_ID) return;

  const tables = conn
    .prepare(
      `select name from sqlite_master
       where type = 'table' and name not like 'sqlite_%'`,
    )
    .all() as Array<{ name: string }>;

  const run = conn.transaction(() => {
    for (const { name } of tables) {
      const cols = conn.prepare(`pragma table_info(${JSON.stringify(name)})`).all() as Array<{
        name: string;
      }>;
      if (!cols.some((c) => c.name === "tenant_id")) continue;
      conn
        .prepare(
          `update ${name} set tenant_id = ? where tenant_id = ?`,
        )
        .run(tenantId, LEGACY_DEMO_STORE_TENANT_ID);
    }
  });
  run();
}

export function getLocalDb(): Database.Database {
  if (holdClosed) {
    throw new Error(WIPED_DB_MESSAGE);
  }
  // Keep the live DEMO_STORE_TENANT_ID binding aligned with identity on every access.
  syncCurrentTenantFromIdentity();
  if (db) return db;

  if (!lazyRecoveryAttempted && readIdentity()) {
    lazyRecoveryAttempted = true;
    try {
      return initLocalDb();
    } catch {
      /* fall through to not initialized */
    }
  }

  throw new Error(LOCAL_DB_NOT_INITIALIZED);
}

/** Open (or create) the local warehouse DB and apply migrations. */
export function initLocalDb(): Database.Database {
  if (holdClosed) {
    throw new Error(WIPED_DB_MESSAGE);
  }
  if (db) {
    syncCurrentTenantFromIdentity();
    return db;
  }

  removeLegacyRootSqlite();

  const identity = readIdentity();
  if (!identity?.tenantId?.trim() || !identity.deviceId?.trim()) {
    initError = DEVICE_IDENTITY_NOT_BOUND;
    throw new Error(DEVICE_IDENTITY_NOT_BOUND);
  }

  const tenantId = syncCurrentTenantFromIdentity();
  const path = sqlitePathFor(identity);
  dbPath = path;

  let lastErr: unknown;
  for (let attempt = 0; attempt < INIT_MAX_ATTEMPTS; attempt++) {
    let conn: Database.Database | null = null;
    try {
      conn = openLocalDbConnection(path);
      runLocalMigrations(conn);
      try {
        retagLegacyDemoTenantRows(conn, tenantId);
      } catch (err) {
        console.warn("[localDb] legacy tenant retag skipped during init:", err);
      }
      try {
        resetStalePushing(conn);
      } catch (err) {
        console.warn("[localDb] resetStalePushing skipped during init:", err);
      }
      db = conn;
      initError = null;
      lazyRecoveryAttempted = false;
      return db;
    } catch (err) {
      lastErr = err;
      if (conn) {
        try {
          conn.close();
        } catch {
          /* ignore close errors during failed init */
        }
      }
      if (isSqliteBusy(err) && attempt < INIT_MAX_ATTEMPTS - 1) {
        sleepMs(INIT_BACKOFF_MS[attempt] ?? 2000);
        continue;
      }
      throw err;
    }
  }

  throw lastErr ?? new Error("Failed to open local SQLite database");
}

/** Lightweight probe for the renderer status banner. */
export function getLocalDbStatus(): LocalDbStatus {
  if (!db) {
    return {
      connected: false,
      path: dbPath,
      error: initError ?? LOCAL_DB_NOT_INITIALIZED,
    };
  }

  try {
    db.prepare("SELECT 1").get();
    const row = db
      .prepare(
        "SELECT COUNT(*) AS applied, MAX(id) AS latest FROM schema_migrations",
      )
      .get() as { applied: number; latest: string | null };
    return {
      connected: true,
      path: dbPath ?? "",
      migrationsApplied: Number(row.applied) || 0,
      latestMigration: row.latest,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Local database probe failed";
    return {
      connected: false,
      path: dbPath,
      error: message,
    };
  }
}

export function reopenLocalDb(): Database.Database {
  holdClosed = false;
  closeLocalDb();
  lazyRecoveryAttempted = false;
  return initLocalDb();
}

/** Close the database and delete its files. Nothing local remains to sync. */
export function wipeLocalDb(): void {
  const path = dbPath ?? sqlitePathFor(readIdentity());
  holdClosed = true;
  lazyRecoveryAttempted = true;
  closeLocalDb();
  dbPath = path;
  initError = WIPED_DB_MESSAGE;
  for (const file of [path, `${path}-wal`, `${path}-shm`]) {
    try {
      rmSync(file, { force: true });
    } catch {
      /* already gone */
    }
  }
}

export function closeLocalDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

export function recordLocalDbInitError(err: unknown): void {
  initError =
    err instanceof Error ? err.message : "Failed to open local SQLite database";
  if (db) {
    try {
      db.close();
    } catch {
      /* ignore close errors during failed init */
    }
  }
  db = null;
  lazyRecoveryAttempted = false;
}
