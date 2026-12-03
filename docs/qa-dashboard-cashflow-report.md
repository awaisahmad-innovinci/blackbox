# QA report: dashboards, cash flow, and POS checklist

**Date:** 2026-12-03  
**Environment:** Local `pnpm dev:api` (:4000), `pnpm dev:web` (:3000), desktop dev available (`pnpm dev:desktop`)  
**Branch/context:** Innovinci tenant (`edce385b-3d8c-48e5-ab96-cecd3e850584`) on API DB  
**Method:** Code review baseline + API probes + browser (web admin). Desktop POS UI verified by **code inspection** (Electron not browser-automatable).

---

## Setup summary (`qa-setup`)

| Check | Result |
|-------|--------|
| API health | `GET /health` → `ok` |
| Web admin | `http://localhost:3000` serves login |
| `@blackbox/shared` build | Required once so API `dev` compiles (`validateTillInjectionAmount`, `till.cash_injected`) |
| Owner login (web API) | `owner` + **`owner123`** works (not `ower123`) |
| Owner login (web UI) | Sign-in → `/app` OK |
| Manager login | `mustafa` + `qwerty123` + `client: desktop` → **200** |
| Cashier login | `alex` + `qwerty123` → **401 Invalid credentials** (blocked for cashier UI pass) |
| TOTP enroll | Not automated; required on desktop before till/fund flows |

---

## Live defects found during QA

| ID | Severity | Finding |
|----|----------|---------|
| **ENV-01** | **Blocker** | `GET /dashboard/owner-overview` → **500** (`42P01` undefined table) when loading drawer balances — breaks **web owner dashboard** (“Something went wrong”). Likely missing cash-ledger tables/migrations on local Postgres (e.g. `manager_drawer_submissions`). |
| **ENV-02** | High | Forgot-password UI stuck on **“Sending…”** after valid email (mail transport / timeout not verified in this run). API `POST /auth/forgot-password` returns generic success JSON. |
| **CRED-01** | Medium | Documented owner password `ower123` incorrect; use **`owner123`**. |
| **CRED-02** | Medium | `alex` credentials invalid on current API DB — cashier checklist **not executed live**. |

---

## Requirement matrix

Legend: **Pass** = matches spec in code + (where tested) UI/API. **Partial** = present but incomplete. **Fail** = contradicts spec. **N/T** = not tested live. **N/A** = product/process item outside code.

### 1. Dashboard and UI (spec 1.x)

| Spec | Requirement | Verdict | Evidence |
|------|-------------|---------|----------|
| 1.1 | Date-range filters on all modules / Owner & Manager dashboards | **Fail** | No date UI on [`DashboardPage.tsx`](apps/desktop/src/renderer/src/features/dashboard/DashboardPage.tsx). Cash Flow + tax report have ranges. |
| 1.2 | Last sync: prior day = date, today = time only | **Pass** | [`formatLastSyncAt`](apps/desktop/src/renderer/src/app/AppShell.tsx) |
| 1.3 | Remove Refresh; auto-refresh after sync | **Fail** | **Refresh** button still in AppShell; `screenKey` reload pattern partial |
| 1.4 | Sync icon by last sync | **Pass** | `RefreshCw` beside last sync text |
| 1.5 | Remove Stock line (Owner/Manager dashboards) | **Fail** | Header still links stock overview [`dashboard-header-actions.tsx`](apps/desktop/src/renderer/src/components/dashboard-header-actions.tsx) |
| 1.6 | Three dashboard panels in one horizontal row | **Partial** | Owner uses 3-col grid; sales row is 4 cards |
| 1.7 | Fund Drawer + Viewer buttons top (Owner) | **Partial** | “Fund drawers” + stock viewer in header only |
| 1.8 | Manager Drawer prominent at top | **Partial** | Manager summary cards below 4 metric cards |
| 1.9 | Owner details in Fund Drawer section | **Partial** | Split between dashboard cards and Cash Flow |
| 1.10 | Cash in Hand below Owner details | **Partial** | Owner drawer balance card; not grouped per spec |
| 1.11 | Recent Receipt → Pending Voucher | **Fail** | Label “Completed purchase vouchers” / key `recentReceipts` |
| 1.12 | Different table background colours app-wide | **Partial** | Web `bg-table`; desktop tables mostly `bg-muted/40` headers |

### 2. Payment and cash flow (spec 2.x)

| Spec | Requirement | Verdict | Evidence |
|------|-------------|---------|----------|
| 2.1 | Card Taken → Card Payment | **Pass** | “Card payments” on dashboard |
| 2.2 | Remove Cash Collected from Owner dashboard | **Pass** | `MANAGER_CARDS` hidden when `isOwner` |
| 2.3 | Cash Collected on Cash Flow screen | **Partial** | Copy references collected cash; not a dedicated headline metric |
| 2.4 | Cash in Hand on Cash Flow | **Partial** | Owner balance in drawer table; label not exact “Cash in hand” |
| 2.5 | Owner sees cash received from Manager | **N/T** | Blocked by owner-overview 500; submissions exist in [`cash-flow.service.ts`](apps/api/src/cash-flow/cash-flow.service.ts) |
| 2.6 | Opening/closing till on Fund Drawer + Cash Flow | **Partial** | Till data on Till page; not fully on Cash Flow header |
| 2.7 | Owner transfer to Manager if sufficient funds | **Pass** (code) | `fundManagerDrawer` + balance checks; **N/T** live |
| 2.8–2.9 | Owner expense blocked if insufficient | **Pass** (code) | `expenseExceedsDrawer` in Cash Flow + web owner |

### 3. Fund drawer and approval (spec 3.x)

| Spec | Requirement | Verdict | Evidence |
|------|-------------|---------|----------|
| 3.1 | Drawer balances correct | **Fail** (env) | API 500 on overview; balances **N/T** reconcile |
| 3.2 | Owner code when releasing funds | **Partial** | Desktop `promptSupervisorTotp({ audience: "owner" })` on fund path [`CashFlowPage.tsx`](apps/desktop/src/renderer/src/features/cash-flow/CashFlowPage.tsx) |
| 3.3 | Owner confirmation code for approval | **Partial** | Web fund form has approval code field |
| 3.4–3.5 | Manager request → Owner Approve/Reject → credit drawer | **Fail** | No request queue entity; direct fund only |
| 3.6 | Remove Status from Fund Drawer | **Pass** | No status column in `DrawerBalanceTable` |

### 4. Tables and financial reports (spec 4.x)

| Spec | Requirement | Verdict | Evidence |
|------|-------------|---------|----------|
| 4.1 | Subtotal on every table | **Partial** | Cash Flow drawer + cashier sales footers |
| 4.2 | Subtotal in Cash Flow header | **Partial** | Subtotal in table footer, not page header |
| 4.3 | Date range on Cash Flow | **Pass** | Today/week/month + date inputs |
| 4.4 | Balances/transactions accurate | **Fail** (env) | Cannot validate while overview 500 |

### 5. UI layout — cashier/manager (spec 5.x)

| Spec | Requirement | Verdict | Evidence |
|------|-------------|---------|----------|
| 5.1 | Important actions in header | **Partial** | Cashier: Open till in dashboard header |
| 5.2 | Open Till in Cashier dashboard header | **Pass** | [`dashboard-header-actions.tsx`](apps/desktop/src/renderer/src/components/dashboard-header-actions.tsx) |
| 5.3 | Opening float visible on Manager dashboard | **Partial** | No dedicated card; drawer balance card exists |
| 5.4 | Drawer balance display improved | **Partial** | Bold balances on owner dashboard list |
| 5.5 | Table colours | **Partial** | Same as 1.12 |
| 5.6 | Remove unnecessary scrolling | **N/T** | Desktop manual |
| 5.7 | Barcode placeholder in search | **N/T** | Uses `ScanBarcodePanel`; desktop manual |
| 5.8 | Bold current quantity on Cashier | **N/T** | Desktop manual |
| 5.9 | Errors visible without scrolling | **N/T** | Desktop manual |

### 6. Functional (spec 6.x)

| Spec | Requirement | Verdict | Evidence |
|------|-------------|---------|----------|
| 6.10 | Forgot password | **Partial** | UI flow opens; API OK; **Send code** hung (ENV-02) |
| 6.11 | Authy → authentication code | **Partial** | Desktop copy fixed; web component file still named `TotpAuthySection`, UI text uses “authentication code” |
| 6.12 | Product active/inactive like vendors | **Pass** | Products list/form status |
| 6.13 | Expected delivery field | **Fail** | No field in repo |
| 6.14 | Cash In when till open (Manager) | **N/T** | Inject till dialog exists |
| 6.15–6.16 | Cash Inject / Out / Return on My Till | **Partial** | Inject exists; Out/Return not found as labeled features |
| 6.17 | F1–F10 sequence on Cashier | **Partial** | Hints list F1–F10 on [`SalePage.tsx`](apps/desktop/src/renderer/src/features/sales/SalePage.tsx) — **N/T** key order |
| 6.18 | Remove F10 post / Ad Focus | **Fail** | `Post sale (F10)` still present |

### 7–8. Inventory and follow-ups (spec 7.x)

| Spec | Requirement | Verdict | Evidence |
|------|-------------|---------|----------|
| 7.19 | Remove reorder / min / max fields | **Fail** | Still in `AddProductSkuDialog` / SKU profile |
| 7.20 | Fix reorder threshold | **N/T** | Logic in low-stock queries |
| 7.21 | 10 units per SKU | **N/A** | Data/ops, not enforced in code |
| 8.22 | Shehwar email data verification | **N/A** | Manual |
| 8.23 | Expected delivery requirements | **N/A** | Product decision |

---

## Desktop role passes (code-backed; live UI not automated)

### Owner (`qa-desktop-owner`)

- **Confirmed in code:** Owner-specific dashboard layout, Card payments label, hidden till-collected cards, Cash Flow date filters + drawer subtotal, owner TOTP on fund (`promptSupervisorTotp` audience owner).
- **Would fail live UI:** Refresh button; stock viewer link; “Completed purchase vouchers”; F10 post button on sale screen (cashier route).
- **Blocked:** Full owner cash-flow validation until **ENV-01** migrations fixed.

### Manager + Cashier (`qa-desktop-mgr-cashier`)

- **Manager:** API login OK with desktop client; dashboard manager cards and Cash Flow submit paths exist in code.
- **Cashier:** Login blocked (**CRED-02**); cannot run till/sale/F-key pass without valid user or password reset.

---

## Browser pass (`qa-browser-web`)

| Test | Result |
|------|--------|
| Owner sign-in | **Pass** |
| Owner dashboard overview cards | **Fail** (ENV-01) |
| Forgot password flow UI | **Partial** (stuck sending) |
| TOTP/Authy wording (users page) | **Partial** (not navigated; grep shows “authentication code” in [`totp-authy-section.tsx`](apps/web/src/components/totp-authy-section.tsx)) |

---

## Balance reconciliation (`qa-reconcile`)

**Not run:** Owner overview and cash-flow report return null/500 on local DB. After applying cash-ledger migrations, rerun:

1. `GET /dashboard/owner-overview` vs sum of `owner_cash_entries` − expenses − openings + submissions.
2. Desktop Cash Flow drawer subtotal vs API `GET /cash-flow/report?from=&to=`.

---

## Release blockers (prioritized)

1. **ENV-01** — Cash-ledger schema missing → owner overview / drawer balances broken on web (and likely cloud-connected desktop).
2. **3.4–3.5** — Approve/Reject fund **request workflow** not implemented (product gap).
3. **6.18** — F10 Post sale still exposed despite spec to remove.
4. **1.1, 1.11** — Dashboard date filters and Pending Voucher rename.
5. **6.13 / 8.23** — Expected delivery undefined.
6. **CRED-02** — Cashier test account invalid for QA.

---

## Recommended next steps

1. Apply Supabase migrations for `owner_cash_entries`, `manager_drawer_openings`, `manager_drawer_submissions`, `cash_expenses` on local API `DATABASE_URL`.
2. Fix or document mail config for forgot-password; add UI timeout/error for failed send.
3. Reset or confirm `alex` password; rerun cashier till/sale checklist on desktop.
4. Use **`owner123`** in QA docs; remove typo `ower123`.
5. Re-run this matrix after schema fix with one scripted day of till + fund + expense movements.