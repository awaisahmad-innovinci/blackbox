-- Lost/stolen quantity write-off from warehouse or floor, approved with an owner code.
insert into public.permissions (key, description)
values (
  'inventory.adjust.write',
  'Write off lost or stolen warehouse or floor quantity'
)
on conflict (key) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r
cross join public.permissions p
where r.key in ('OWNER', 'WAREHOUSE_MANAGER')
  and p.key = 'inventory.adjust.write'
on conflict do nothing;

create table if not exists public.inventory_adjustments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  warehouse_id uuid not null references public.warehouses (id) on delete restrict,
  product_sku_id uuid not null references public.product_skus (id) on delete restrict,
  location text not null,
  quantity numeric(14, 4) not null,
  reason text not null,
  created_by_user_id uuid references public.users (id) on delete set null,
  approved_by_user_id uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint inventory_adjustments_location_check
    check (location in ('WAREHOUSE', 'FLOOR')),
  constraint inventory_adjustments_reason_check
    check (reason in ('LOST', 'STOLEN')),
  constraint inventory_adjustments_quantity_check
    check (quantity > 0)
);

create index if not exists inventory_adjustments_tenant_id_idx
  on public.inventory_adjustments (tenant_id);
create index if not exists inventory_adjustments_product_sku_id_idx
  on public.inventory_adjustments (product_sku_id);
create index if not exists inventory_adjustments_warehouse_id_idx
  on public.inventory_adjustments (warehouse_id);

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
      'auth.logout',
      'price.changed',
      'sale.voided',
      'purchase_order.sent',
      'purchase_order.cancelled',
      'goods_receipt.draft_saved',
      'goods_receipt.cancelled',
      'inventory_out.cancelled',
      'inventory_out_return.cancelled',
      'vendor_return.settled',
      'owner_cash.added',
      'user.roles_changed',
      'role.permissions_changed',
      'page.viewed',
      'inventory.stock_adjusted',
      'product.added',
      'product.edited',
      'product.deleted',
      'product_sku.added',
      'product_sku.edited',
      'product_sku.deleted',
      'product_sku_barcode.added',
      'product_sku_barcode.edited',
      'product_sku_barcode.deleted',
      'brand.added',
      'brand.edited',
      'brand.deleted',
      'category.added',
      'category.edited',
      'category.deleted',
      'unit.added',
      'unit.edited',
      'unit.deleted',
      'warehouse.added',
      'warehouse.edited',
      'warehouse.deleted',
      'location.added',
      'location.edited',
      'location.deleted',
      'vendor_group.added',
      'vendor_group.edited',
      'vendor_group.deleted',
      'vendor.added',
      'vendor.edited',
      'vendor.deleted',
      'vendor_contact.added',
      'vendor_contact.edited',
      'vendor_contact.deleted',
      'vendor_sku.added',
      'vendor_sku.edited',
      'vendor_sku.deleted',
      'purchase_order.added',
      'purchase_order.edited',
      'purchase_order.deleted',
      'user.added',
      'user.edited',
      'user.deleted',
      'role.added',
      'role.edited',
      'role.deleted',
      'device.added',
      'device.edited',
      'device.deleted',
      'shop.added',
      'shop.edited',
      'shop.deleted'
    )
  );
