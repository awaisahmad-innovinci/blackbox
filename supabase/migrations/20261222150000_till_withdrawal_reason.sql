-- Optional free-text reason recorded when cash is withdrawn from a till.
alter table public.till_withdrawals
  add column if not exists reason text;
