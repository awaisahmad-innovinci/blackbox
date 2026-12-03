-- Owner approval for manager cash submissions.

alter table public.manager_drawer_submissions
  add column if not exists status text;

update public.manager_drawer_submissions
set status = 'accepted'
where status is null;

alter table public.manager_drawer_submissions
  alter column status set default 'pending';

alter table public.manager_drawer_submissions
  alter column status set not null;

alter table public.manager_drawer_submissions
  add column if not exists resolved_at timestamptz;

alter table public.manager_drawer_submissions
  add column if not exists resolved_by_user_id uuid references public.users (id) on delete set null;

alter table public.manager_drawer_submissions
  add column if not exists resolved_by_name text not null default '';

alter table public.manager_drawer_submissions
  drop constraint if exists manager_drawer_submissions_status_check;

alter table public.manager_drawer_submissions
  add constraint manager_drawer_submissions_status_check check (
    status in ('pending', 'accepted', 'rejected')
  );

create index if not exists manager_drawer_submissions_pending_idx
  on public.manager_drawer_submissions (tenant_id, status)
  where status = 'pending';

alter table public.activity_logs
  drop constraint if exists activity_logs_event_type_check;

alter table public.activity_logs
  add constraint activity_logs_event_type_check check (
    event_type in (
      'sale.held_discarded',
      'sale.line_removed',
      'sale.line_qty_adjusted',
      'sale.foc_posted',
      'sale.return_posted',
      'sale.return_issued',
      'sale.return_refunded',
      'till.opened',
      'till.cash_collected',
      'till.cash_injected',
      'till.limit_reached',
      'till.withdrawn_full',
      'till.reopened',
      'till.closed',
      'sale.posted',
      'purchase_order.created',
      'goods_receipt.posted',
      'inventory_out.posted',
      'inventory_out_return.posted',
      'vendor_return.posted',
      'cash_expense.recorded',
      'drawer.opened',
      'drawer.submitted',
      'drawer.submission_accepted',
      'drawer.submission_rejected',
      'vendor.paid',
      'auth.login',
      'auth.logout'
    )
  );