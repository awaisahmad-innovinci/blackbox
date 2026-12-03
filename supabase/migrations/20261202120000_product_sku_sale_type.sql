alter table public.product_skus
  add column if not exists sale_type text not null
  default 'Goods at standard rate (default)';

comment on column public.product_skus.sale_type is
  'FBR DI saleType for this SKU';