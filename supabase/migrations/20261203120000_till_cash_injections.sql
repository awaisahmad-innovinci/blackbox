create table if not exists public.till_cash_injections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  till_session_id uuid not null references public.till_sessions (id) on delete cascade,
  funded_by_user_id uuid not null references public.users (id) on delete restrict,
  funded_by_name text not null default '',
  injected_by_user_id uuid not null references public.users (id) on delete restrict,
  injected_by_name text not null default '',
  amount numeric(14, 4) not null,
  created_at timestamptz not null default now(),
  constraint till_cash_injections_amount_check check (amount > 0)
);

create index if not exists till_cash_injections_tenant_id_idx
  on public.till_cash_injections (tenant_id);

create index if not exists till_cash_injections_till_session_id_idx
  on public.till_cash_injections (till_session_id);

create index if not exists till_cash_injections_funded_by_user_id_idx
  on public.till_cash_injections (tenant_id, funded_by_user_id);