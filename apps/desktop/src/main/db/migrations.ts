import type Database from "better-sqlite3";
import { backfillLocalEntityVersions } from "./entity-versions-local";

/**
 * Local SQLite schema for offline inventory (Phase A foundation).
 * Sync metadata columns are ready for a later sync engine; Dashboard still uses HTTP.
 */
type Migration = {
  id: string;
  sql: string;
  after?: (db: Database.Database) => void;
};

function ensureInventoryOutReturnTotalsColumns(db: Database.Database): void {
  const returnCols = (
    db.prepare("pragma table_info(inventory_out_returns)").all() as {
      name: string;
    }[]
  ).map((c) => c.name);
  if (returnCols.length > 0) {
    if (!returnCols.includes("subtotal")) {
      db.exec(
        `alter table inventory_out_returns add column subtotal real not null default 0`,
      );
    }
    if (!returnCols.includes("total")) {
      db.exec(
        `alter table inventory_out_returns add column total real not null default 0`,
      );
    }
  }

  const itemCols = (
    db.prepare("pragma table_info(inventory_out_return_items)").all() as {
      name: string;
    }[]
  ).map((c) => c.name);
  if (itemCols.length > 0 && !itemCols.includes("inventory_out_item_id")) {
    db.exec(
      `alter table inventory_out_return_items add column inventory_out_item_id text`,
    );
  }
}

function ensureInventoryOutReturnItemsNullableBalanceLink(
  db: Database.Database,
): void {
  const tableExists = db
    .prepare(
      `select 1 from sqlite_master where type = 'table' and name = 'inventory_out_return_items' limit 1`,
    )
    .get();
  if (!tableExists) return;

  const itemColInfo = db
    .prepare("pragma table_info(inventory_out_return_items)")
    .all() as { name: string; notnull: number }[];
  const balanceLinkCol = itemColInfo.find(
    (c) => c.name === "inventory_out_item_id",
  );
  if (!balanceLinkCol || balanceLinkCol.notnull !== 1) return;

  db.exec(`
    create table inventory_out_return_items_new (
      id text primary key,
      tenant_id text not null,
      inventory_out_return_id text not null,
      product_sku_id text not null,
      inventory_out_item_id text,
      quantity real not null,
      unit_cost real not null default 0,
      created_at text not null,
      updated_at text not null,
      sync_status text not null default 'synced',
      server_updated_at text
    );

    insert into inventory_out_return_items_new (
      id, tenant_id, inventory_out_return_id, product_sku_id,
      inventory_out_item_id, quantity, unit_cost,
      created_at, updated_at, sync_status, server_updated_at
    )
    select
      id, tenant_id, inventory_out_return_id, product_sku_id,
      inventory_out_item_id, quantity, unit_cost,
      created_at, updated_at, sync_status, server_updated_at
    from inventory_out_return_items;

    drop table inventory_out_return_items;
    alter table inventory_out_return_items_new rename to inventory_out_return_items;

    create index if not exists inventory_out_return_items_tenant_id_idx
      on inventory_out_return_items (tenant_id);
    create index if not exists inventory_out_return_items_return_id_idx
      on inventory_out_return_items (inventory_out_return_id);
    create index if not exists inventory_out_return_items_product_sku_id_idx
      on inventory_out_return_items (product_sku_id);
  `);
}

const MIGRATIONS: Migration[] = [
  {
    id: "001_local_inventory",
    sql: `
create table if not exists schema_migrations (
  id text primary key,
  applied_at text not null default (datetime('now'))
);

create table if not exists categories (
  id text primary key,
  tenant_id text not null,
  name text not null,
  description text not null default '',
  status text not null default 'active',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, name)
);

create table if not exists brands (
  id text primary key,
  tenant_id text not null,
  name text not null,
  description text not null default '',
  status text not null default 'active',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, name)
);

create table if not exists units (
  id text primary key,
  tenant_id text not null,
  name text not null,
  abbreviation text not null,
  type text not null default 'count',
  status text not null default 'active',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, abbreviation)
);

create table if not exists products (
  id text primary key,
  tenant_id text not null,
  name text not null,
  brand_id text,
  category_id text,
  description text not null default '',
  image_path text,
  status text not null default 'active',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text
);

create table if not exists product_skus (
  id text primary key,
  tenant_id text not null,
  product_id text not null,
  sku text not null,
  barcode text,
  variant_name text not null default '',
  size_value text,
  size_unit text,
  base_unit_id text,
  cost_price real not null default 0,
  selling_price real not null default 0,
  reorder_level real not null default 0,
  track_inventory integer not null default 1,
  status text not null default 'active',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, sku)
);

create table if not exists vendors (
  id text primary key,
  tenant_id text not null,
  name text not null,
  vendor_code text not null,
  contact_person text,
  phone text,
  email text,
  address text,
  city text,
  country text,
  tax_number text,
  notes text not null default '',
  status text not null default 'active',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, vendor_code)
);

create table if not exists vendor_skus (
  id text primary key,
  tenant_id text not null,
  vendor_id text not null,
  product_sku_id text not null,
  vendor_sku_code text,
  purchase_unit_id text,
  units_per_purchase_unit real not null default 1,
  purchase_price real not null default 0,
  minimum_order_quantity real not null default 1,
  lead_time_days integer not null default 0,
  is_preferred integer not null default 0,
  status text not null default 'active',
  notes text not null default '',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, vendor_id, product_sku_id)
);

create table if not exists warehouses (
  id text primary key,
  tenant_id text not null,
  name text not null,
  code text not null,
  location text,
  status text not null default 'active',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, code)
);

create table if not exists inventory_stock (
  id text primary key,
  tenant_id text not null,
  product_sku_id text not null,
  warehouse_id text not null,
  quantity_on_hand real not null default 0,
  quantity_reserved real not null default 0,
  quantity_available real not null default 0,
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, product_sku_id, warehouse_id)
);

create table if not exists inventory_movements (
  id text primary key,
  tenant_id text not null,
  product_sku_id text not null,
  warehouse_id text not null,
  movement_type text not null,
  quantity real not null,
  reference_type text,
  reference_id text,
  reason text not null default '',
  created_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text
);

create table if not exists purchase_orders (
  id text primary key,
  tenant_id text not null,
  po_number text not null,
  vendor_id text not null,
  warehouse_id text not null,
  status text not null default 'DRAFT',
  order_date text not null,
  expected_date text,
  subtotal real not null default 0,
  discount real not null default 0,
  tax real not null default 0,
  total real not null default 0,
  notes text not null default '',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, po_number)
);

create table if not exists purchase_order_items (
  id text primary key,
  tenant_id text not null,
  purchase_order_id text not null,
  product_sku_id text not null,
  vendor_sku_id text,
  quantity real not null,
  unit_cost real not null,
  tax real not null default 0,
  discount real not null default 0,
  line_total real not null,
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text
);

create table if not exists goods_receipts (
  id text primary key,
  tenant_id text not null,
  receipt_number text not null,
  purchase_order_id text not null,
  warehouse_id text not null,
  status text not null default 'DRAFT',
  received_at text,
  notes text not null default '',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, receipt_number)
);

create table if not exists goods_receipt_items (
  id text primary key,
  tenant_id text not null,
  goods_receipt_id text not null,
  purchase_order_item_id text,
  product_sku_id text not null,
  ordered_quantity real not null default 0,
  received_quantity real not null,
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text
);

create table if not exists sync_meta (
  key text primary key,
  value text not null,
  updated_at text not null default (datetime('now'))
);
`,
  },
  {
    id: "002_vendor_management",
    sql: `
create table if not exists vendor_groups (
  id text primary key,
  tenant_id text not null,
  name text not null,
  description text not null default '',
  status text not null default 'active',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, name)
);

create table if not exists vendor_contacts (
  id text primary key,
  tenant_id text not null,
  vendor_id text not null,
  contact_type text not null,
  name text,
  phone text,
  email text,
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, vendor_id, contact_type)
);
`,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(vendors)").all() as { name: string }[]
      ).map((c) => c.name);
      const add = (name: string, ddl: string) => {
        if (!cols.includes(name)) db.exec(`alter table vendors add column ${ddl}`);
      };
      add("group_id", "group_id text");
      add("state", "state text");
      add("postal_code", "postal_code text");
      add("sales_target", "sales_target real");
      add("credit_limit", "credit_limit real");
      add("payment_terms", "payment_terms text");

      // Migrate legacy contacts then drop columns when present
      if (cols.includes("contact_person") || cols.includes("phone") || cols.includes("email")) {
        db.exec(`
          insert or ignore into vendor_contacts (
            id, tenant_id, vendor_id, contact_type, name, phone, email, created_at, updated_at
          )
          select
            lower(hex(randomblob(16))),
            tenant_id,
            id,
            'PRIMARY',
            nullif(trim(coalesce(contact_person, '')), ''),
            nullif(trim(coalesce(phone, '')), ''),
            nullif(trim(coalesce(email, '')), ''),
            datetime('now'),
            datetime('now')
          from vendors
          where coalesce(contact_person, '') <> ''
             or coalesce(phone, '') <> ''
             or coalesce(email, '') <> '';
        `);
        for (const col of ["contact_person", "phone", "email"] as const) {
          if (cols.includes(col)) {
            try {
              db.exec(`alter table vendors drop column ${col}`);
            } catch {
              /* older sqlite without DROP COLUMN — leave unused columns */
            }
          }
        }
      }
    },
  },
  {
    id: "003_product_management",
    sql: `-- column adds applied in after()`,
    after: (db) => {
      const productCols = (
        db.prepare("pragma table_info(products)").all() as { name: string }[]
      ).map((c) => c.name);
      const addProduct = (name: string, ddl: string) => {
        if (!productCols.includes(name)) {
          db.exec(`alter table products add column ${ddl}`);
        }
      };
      addProduct("product_code", "product_code text");
      addProduct("product_type", "product_type text not null default 'STOCK_ITEM'");

      db.exec(`
        update products
        set product_code = 'PRD-' || substr(id, 1, 8)
        where product_code is null or product_code = '';
      `);

      const skuCols = (
        db.prepare("pragma table_info(product_skus)").all() as { name: string }[]
      ).map((c) => c.name);
      const addSku = (name: string, ddl: string) => {
        if (!skuCols.includes(name)) {
          db.exec(`alter table product_skus add column ${ddl}`);
        }
      };
      addSku("purchase_unit_id", "purchase_unit_id text");
      addSku(
        "units_per_purchase_unit",
        "units_per_purchase_unit real not null default 1",
      );
      addSku(
        "minimum_stock_level",
        "minimum_stock_level real not null default 0",
      );
      addSku("maximum_stock_level", "maximum_stock_level real");
    },
  },
  {
    id: "004_purchase_order_management",
    sql: `-- column adds applied in after()`,
    after: (db) => {
      const poCols = (
        db.prepare("pragma table_info(purchase_orders)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      if (!poCols.includes("other_charges")) {
        db.exec(
          `alter table purchase_orders add column other_charges real not null default 0`,
        );
      }

      const itemCols = (
        db.prepare("pragma table_info(purchase_order_items)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      const addItem = (name: string, ddl: string) => {
        if (!itemCols.includes(name)) {
          db.exec(`alter table purchase_order_items add column ${ddl}`);
        }
      };
      addItem("purchase_unit_id", "purchase_unit_id text");
      addItem(
        "units_per_purchase_unit",
        "units_per_purchase_unit real not null default 1",
      );
    },
  },
  {
    id: "005_purchase_receiving",
    sql: `-- column adds applied in after()`,
    after: (db) => {
      const grCols = (
        db.prepare("pragma table_info(goods_receipts)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      const addGr = (name: string, ddl: string) => {
        if (!grCols.includes(name)) {
          db.exec(`alter table goods_receipts add column ${ddl}`);
        }
      };
      addGr("vendor_id", "vendor_id text");
      addGr("voucher_number", "voucher_number text");
      addGr("subtotal", "subtotal real not null default 0");
      addGr("discount", "discount real not null default 0");
      addGr("tax", "tax real not null default 0");
      addGr("other_charges", "other_charges real not null default 0");
      addGr("total", "total real not null default 0");

      const itemCols = (
        db.prepare("pragma table_info(goods_receipt_items)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      const addItem = (name: string, ddl: string) => {
        if (!itemCols.includes(name)) {
          db.exec(`alter table goods_receipt_items add column ${ddl}`);
        }
      };
      addItem("vendor_sku_id", "vendor_sku_id text");
      addItem("purchase_unit_id", "purchase_unit_id text");
      addItem(
        "units_per_purchase_unit",
        "units_per_purchase_unit real not null default 1",
      );
      addItem("po_unit_cost", "po_unit_cost real not null default 0");
      addItem(
        "receiving_unit_cost",
        "receiving_unit_cost real not null default 0",
      );
      addItem("line_total", "line_total real not null default 0");
    },
  },
  {
    id: "006_inventory_out",
    sql: `
create table if not exists inventory_outs (
  id text primary key,
  tenant_id text not null,
  out_number text not null,
  warehouse_id text not null,
  out_date text not null,
  reference text,
  notes text not null default '',
  status text not null default 'POSTED',
  subtotal real not null default 0,
  total real not null default 0,
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, out_number)
);

create table if not exists inventory_out_items (
  id text primary key,
  tenant_id text not null,
  inventory_out_id text not null,
  product_sku_id text not null,
  quantity real not null,
  unit_cost real not null default 0,
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text
);

create index if not exists inventory_outs_tenant_id_idx on inventory_outs (tenant_id);
create index if not exists inventory_outs_warehouse_id_idx on inventory_outs (warehouse_id);
create index if not exists inventory_out_items_tenant_id_idx on inventory_out_items (tenant_id);
create index if not exists inventory_out_items_out_id_idx on inventory_out_items (inventory_out_id);
create index if not exists inventory_out_items_product_sku_id_idx on inventory_out_items (product_sku_id);
`,
  },
  {
    id: "007_inventory_out_align",
    sql: `-- column adds applied in after()`,
    after: (db) => {
      const outCols = (
        db.prepare("pragma table_info(inventory_outs)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      const addOut = (name: string, ddl: string) => {
        if (!outCols.includes(name)) {
          db.exec(`alter table inventory_outs add column ${ddl}`);
        }
      };
      addOut("reference", "reference text");
      addOut("subtotal", "subtotal real not null default 0");
      addOut("total", "total real not null default 0");

      if (outCols.includes("reference_number")) {
        db.exec(`
          update inventory_outs
          set reference = coalesce(reference, reference_number)
          where reference is null and reference_number is not null
        `);
      }
      if (outCols.includes("total_cost")) {
        db.exec(`
          update inventory_outs
          set total = case when total = 0 then coalesce(total_cost, 0) else total end
        `);
      }

      const itemCols = (
        db.prepare("pragma table_info(inventory_out_items)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      const addItem = (name: string, ddl: string) => {
        if (!itemCols.includes(name)) {
          db.exec(`alter table inventory_out_items add column ${ddl}`);
        }
      };
      addItem("unit_cost", "unit_cost real not null default 0");
      if (itemCols.includes("average_cost")) {
        db.exec(`
          update inventory_out_items
          set unit_cost = case when unit_cost = 0 then coalesce(average_cost, 0) else unit_cost end
        `);
      }
    },
  },
  {
    id: "008_sync_outbox",
    sql: `
create table if not exists local_sync_outbox (
  change_id text primary key,
  tenant_id text not null,
  origin_device_id text not null,
  stream text not null,
  entity_type text not null,
  entity_id text not null,
  operation text not null,
  payload text not null,
  base_entity_version integer not null default 0,
  created_at text not null default (datetime('now')),
  status text not null default 'pending',
  attempts integer not null default 0,
  last_error text,
  acked_at text,
  cloud_seq text
);

create table if not exists local_applied_changes (
  change_id text primary key,
  seq integer not null,
  stream text not null,
  applied_at text not null default (datetime('now'))
);

create table if not exists local_sync_state (
  stream text primary key,
  pull_cursor text not null default '0',
  last_push_at text,
  last_pull_at text,
  last_error text
);
`,
  },
  {
    id: "009_gr_item_discount_percent",
    sql: `-- column add applied in after()`,
    after: (db) => {
      const itemCols = (
        db.prepare("pragma table_info(goods_receipt_items)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      if (!itemCols.includes("discount_percent")) {
        db.exec(
          `alter table goods_receipt_items add column discount_percent real not null default 0`,
        );
      }
    },
  },
  {
    id: "010_gr_item_bonus_quantity",
    sql: `-- column add applied in after()`,
    after: (db) => {
      const itemCols = (
        db.prepare("pragma table_info(goods_receipt_items)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      if (!itemCols.includes("bonus_quantity")) {
        db.exec(
          `alter table goods_receipt_items add column bonus_quantity real not null default 0`,
        );
      }
    },
  },
  {
    id: "011_vendor_returns",
    sql: `
create table if not exists vendor_returns (
  id text primary key,
  tenant_id text not null,
  return_number text not null,
  vendor_id text not null,
  warehouse_id text not null,
  return_date text not null,
  notes text not null default '',
  status text not null default 'OPEN',
  subtotal real not null default 0,
  total real not null default 0,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now')),
  sync_status text not null default 'pending',
  server_updated_at text
);
create index if not exists vendor_returns_tenant_id_idx on vendor_returns (tenant_id);
create index if not exists vendor_returns_vendor_id_idx on vendor_returns (vendor_id);
create index if not exists vendor_returns_warehouse_id_idx on vendor_returns (warehouse_id);

create table if not exists vendor_return_items (
  id text primary key,
  tenant_id text not null,
  vendor_return_id text not null,
  product_sku_id text not null,
  vendor_sku_id text,
  purchase_unit_id text,
  units_per_purchase_unit real not null default 1,
  quantity real not null,
  unit_cost real not null default 0,
  reason text not null,
  settlement text,
  goods_receipt_id text,
  created_at text not null default (datetime('now')),
  updated_at text not null default (datetime('now')),
  sync_status text not null default 'pending',
  server_updated_at text
);
create index if not exists vendor_return_items_tenant_id_idx on vendor_return_items (tenant_id);
create index if not exists vendor_return_items_return_id_idx on vendor_return_items (vendor_return_id);
create index if not exists vendor_return_items_product_sku_id_idx on vendor_return_items (product_sku_id);
`,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(goods_receipts)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      if (!cols.includes("return_credit")) {
        db.exec(
          `alter table goods_receipts add column return_credit real not null default 0`,
        );
      }
    },
  },
  {
    id: "012_local_entity_versions",
    sql: `
create table if not exists local_entity_versions (
  entity_type text not null,
  entity_id text not null,
  entity_version integer not null default 0,
  primary key (entity_type, entity_id)
);
`,
    after: (db) => {
      backfillLocalEntityVersions(db);
    },
  },
  {
    id: "013_goods_receipt_charge_fields",
    sql: `-- column adds applied in after()`,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(goods_receipts)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      const add = (name: string, ddl: string) => {
        if (!cols.includes(name)) {
          db.exec(`alter table goods_receipts add column ${ddl}`);
        }
      };
      add("adv_tax", "adv_tax real not null default 0");
      add("gst", "gst real not null default 0");
      add("incentive", "incentive real not null default 0");
      add("shelf_rent", "shelf_rent real not null default 0");
    },
  },
  {
    id: "014_product_sku_barcodes",
    sql: `
create table if not exists product_sku_barcodes (
  id text primary key,
  tenant_id text not null,
  product_sku_id text not null,
  barcode text not null,
  status text not null default 'active',
  created_at text not null,
  updated_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text,
  unique (tenant_id, barcode)
);

create index if not exists product_sku_barcodes_sku_id_idx
  on product_sku_barcodes (product_sku_id);
`,
    after: (db) => {
      db.exec(`
insert into product_sku_barcodes (
  id, tenant_id, product_sku_id, barcode, status, created_at, updated_at, sync_status
)
select
  lower(hex(randomblob(4))) || '-' ||
  lower(hex(randomblob(2))) || '-4' ||
  substr(lower(hex(randomblob(2))), 2) || '-' ||
  substr('89ab', abs(random()) % 4 + 1, 1) ||
  substr(lower(hex(randomblob(2))), 2) || '-' ||
  lower(hex(randomblob(6))),
  tenant_id,
  id,
  barcode,
  'active',
  datetime('now'),
  datetime('now'),
  'synced'
from product_skus
where barcode is not null and trim(barcode) != ''
  and not exists (
    select 1 from product_sku_barcodes b
    where b.tenant_id = product_skus.tenant_id
      and b.barcode = product_skus.barcode
  );
`);
    },
  },
  {
    id: "015_sku_barcode_multiplier_box_price",
    sql: `-- column adds applied in after()`,
    after: (db) => {
      const barcodeCols = (
        db.prepare("pragma table_info(product_sku_barcodes)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      if (!barcodeCols.includes("quantity_multiplier")) {
        db.exec(
          `alter table product_sku_barcodes add column quantity_multiplier real not null default 1`,
        );
      }

      const skuCols = (
        db.prepare("pragma table_info(product_skus)").all() as { name: string }[]
      ).map((c) => c.name);
      if (!skuCols.includes("selling_price_per_purchase_unit")) {
        db.exec(
          `alter table product_skus add column selling_price_per_purchase_unit real`,
        );
      }
    },
  },
  {
    id: "016_vendor_return_qty_pcs",
    sql: `
update vendor_return_items
set quantity = quantity * units_per_purchase_unit
where units_per_purchase_unit > 0;
`,
  },
  {
    id: "017_po_item_order_unit",
    sql: `-- column add applied in after()`,
    after: (db) => {
      const itemCols = (
        db.prepare("pragma table_info(purchase_order_items)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);
      if (!itemCols.includes("order_unit")) {
        db.exec(
          `alter table purchase_order_items add column order_unit text not null default 'box'`,
        );
      }
    },
  },
  {
    id: "018_inventory_out_balance_and_returns",
    sql: `-- applied in after()`,
    after: (db) => {
      db.exec(`
        create table if not exists inventory_out_lines (
          id text primary key,
          tenant_id text not null,
          inventory_out_id text not null,
          product_sku_id text not null,
          quantity real not null,
          unit_cost real not null default 0,
          created_at text not null,
          updated_at text not null,
          sync_status text not null default 'synced',
          server_updated_at text
        );
        create index if not exists inventory_out_lines_tenant_id_idx
          on inventory_out_lines (tenant_id);
        create index if not exists inventory_out_lines_out_id_idx
          on inventory_out_lines (inventory_out_id);
        create index if not exists inventory_out_lines_product_sku_id_idx
          on inventory_out_lines (product_sku_id);
      `);

      const itemCols = (
        db.prepare("pragma table_info(inventory_out_items)").all() as {
          name: string;
        }[]
      ).map((c) => c.name);

      if (itemCols.includes("inventory_out_id")) {
        db.exec(`
          insert or ignore into inventory_out_lines (
            id, tenant_id, inventory_out_id, product_sku_id, quantity, unit_cost,
            created_at, updated_at, sync_status, server_updated_at
          )
          select
            id, tenant_id, inventory_out_id, product_sku_id, quantity, unit_cost,
            created_at, updated_at, sync_status, server_updated_at
          from inventory_out_items;
        `);

        db.exec(`
          create table inventory_out_items_new (
            id text primary key,
            tenant_id text not null,
            warehouse_id text not null,
            product_sku_id text not null,
            quantity real not null,
            unit_cost real not null default 0,
            created_at text not null,
            updated_at text not null,
            sync_status text not null default 'synced',
            server_updated_at text,
            unique (tenant_id, warehouse_id, product_sku_id)
          );
        `);

        db.exec(`
          insert into inventory_out_items_new (
            id, tenant_id, warehouse_id, product_sku_id, quantity, unit_cost,
            created_at, updated_at, sync_status, server_updated_at
          )
          select
            min(i.id),
            i.tenant_id,
            o.warehouse_id,
            i.product_sku_id,
            sum(i.quantity),
            max(i.unit_cost),
            min(i.created_at),
            max(i.updated_at),
            'synced',
            max(i.server_updated_at)
          from inventory_out_items i
          inner join inventory_outs o on o.id = i.inventory_out_id
          group by i.tenant_id, o.warehouse_id, i.product_sku_id
          having sum(i.quantity) > 0;
        `);

        db.exec(`drop table inventory_out_items`);
        db.exec(
          `alter table inventory_out_items_new rename to inventory_out_items`,
        );
        db.exec(`
          create index if not exists inventory_out_items_tenant_id_idx
            on inventory_out_items (tenant_id);
          create index if not exists inventory_out_items_warehouse_id_idx
            on inventory_out_items (warehouse_id);
          create index if not exists inventory_out_items_product_sku_id_idx
            on inventory_out_items (product_sku_id);
        `);
      } else if (!itemCols.includes("warehouse_id")) {
        db.exec(
          `alter table inventory_out_items add column warehouse_id text not null default ''`,
        );
      }

      db.exec(`
        create table if not exists inventory_out_returns (
          id text primary key,
          tenant_id text not null,
          return_number text not null,
          warehouse_id text not null,
          return_date text not null,
          notes text not null default '',
          status text not null default 'POSTED',
          subtotal real not null default 0,
          total real not null default 0,
          created_at text not null,
          updated_at text not null,
          sync_status text not null default 'synced',
          server_updated_at text,
          unique (tenant_id, return_number)
        );
        create index if not exists inventory_out_returns_tenant_id_idx
          on inventory_out_returns (tenant_id);
        create index if not exists inventory_out_returns_warehouse_id_idx
          on inventory_out_returns (warehouse_id);

        create table if not exists inventory_out_return_items (
          id text primary key,
          tenant_id text not null,
          inventory_out_return_id text not null,
          product_sku_id text not null,
          inventory_out_item_id text,
          quantity real not null,
          unit_cost real not null default 0,
          created_at text not null,
          updated_at text not null,
          sync_status text not null default 'synced',
          server_updated_at text
        );
        create index if not exists inventory_out_return_items_tenant_id_idx
          on inventory_out_return_items (tenant_id);
        create index if not exists inventory_out_return_items_return_id_idx
          on inventory_out_return_items (inventory_out_return_id);
        create index if not exists inventory_out_return_items_product_sku_id_idx
          on inventory_out_return_items (product_sku_id);
      `);

      ensureInventoryOutReturnTotalsColumns(db);
      ensureInventoryOutReturnItemsNullableBalanceLink(db);
    },
  },
  {
    id: "019_inventory_out_return_totals",
    sql: `-- column adds applied in after()`,
    after: (db) => {
      ensureInventoryOutReturnTotalsColumns(db);
    },
  },
  {
    id: "020_inventory_out_return_items_nullable_balance_link",
    sql: `-- table rebuild applied in after()`,
    after: (db) => {
      ensureInventoryOutReturnItemsNullableBalanceLink(db);
    },
  },
  {
    id: "021_sales",
    sql: `
      create table if not exists sales (
        id text primary key,
        tenant_id text not null,
        sale_number text not null,
        warehouse_id text not null,
        status text not null default 'POSTED',
        subtotal real not null default 0,
        gst_rate real not null default 0,
        gst_amount real not null default 0,
        sales_tax_rate real not null default 0,
        sales_tax_amount real not null default 0,
        total real not null default 0,
        device_id text,
        posted_by text,
        posted_at text,
        notes text not null default '',
        created_at text not null,
        updated_at text not null,
        sync_status text not null default 'synced',
        server_updated_at text,
        unique (tenant_id, sale_number)
      );
      create index if not exists sales_tenant_id_idx on sales (tenant_id);
      create index if not exists sales_warehouse_id_idx on sales (warehouse_id);
      create index if not exists sales_posted_at_idx on sales (posted_at);

      create table if not exists sale_lines (
        id text primary key,
        tenant_id text not null,
        sale_id text not null,
        product_sku_id text not null,
        quantity real not null,
        unit_price real not null default 0,
        line_total real not null default 0,
        sell_unit text not null default 'pc',
        barcode text,
        created_at text not null,
        updated_at text not null,
        sync_status text not null default 'synced',
        server_updated_at text
      );
      create index if not exists sale_lines_tenant_id_idx on sale_lines (tenant_id);
      create index if not exists sale_lines_sale_id_idx on sale_lines (sale_id);
      create index if not exists sale_lines_product_sku_id_idx on sale_lines (product_sku_id);

      create table if not exists sale_payments (
        id text primary key,
        tenant_id text not null,
        sale_id text not null,
        method text not null,
        amount real not null,
        reference text not null default '',
        created_at text not null,
        updated_at text not null,
        sync_status text not null default 'synced',
        server_updated_at text
      );
      create index if not exists sale_payments_tenant_id_idx on sale_payments (tenant_id);
      create index if not exists sale_payments_sale_id_idx on sale_payments (sale_id);
    `,
  },
  {
    id: "022_sales_receipt_fields",
    sql: `
      alter table sales add column customer_name text not null default 'CASH SALES CUSTOMER';
      alter table sales add column posted_by_name text;
    `,
  },
  {
    id: "023_sales_cash_tendered",
    sql: `alter table sales add column cash_tendered real;`,
  },
  {
    id: "024_supervisor_totp",
    sql: `
      create table if not exists supervisor_totp (
        user_id text primary key,
        tenant_id text not null,
        secret_base32 text not null,
        updated_at text not null default (datetime('now'))
      );
      create index if not exists supervisor_totp_tenant_id_idx
        on supervisor_totp (tenant_id);
    `,
  },
  {
    id: "025_till_sessions",
    sql: `
      create table if not exists till_sessions (
        id text primary key,
        tenant_id text not null,
        user_id text not null,
        user_name text not null default '',
        status text not null,
        note_10 integer not null default 0,
        note_20 integer not null default 0,
        note_50 integer not null default 0,
        note_100 integer not null default 0,
        note_500 integer not null default 0,
        note_1000 integer not null default 0,
        note_5000 integer not null default 0,
        opening_total real not null default 0,
        opening_balance real not null default 0,
        current_cash_balance real not null default 0,
        max_cash_limit real not null default 0,
        opened_at text,
        closed_at text,
        approved_by_user_id text,
        approved_by_name text,
        approved_at text,
        reopened_by_user_id text,
        reopened_by_name text,
        close_reason text,
        created_at text not null,
        updated_at text not null
      );
      create index if not exists till_sessions_tenant_id_idx on till_sessions (tenant_id);
      create index if not exists till_sessions_user_id_idx on till_sessions (user_id);
      create index if not exists till_sessions_status_idx on till_sessions (status);

      create table if not exists till_withdrawals (
        id text primary key,
        tenant_id text not null,
        till_session_id text not null,
        withdrawn_by_user_id text not null,
        withdrawn_by_name text not null default '',
        note_10 integer not null default 0,
        note_20 integer not null default 0,
        note_50 integer not null default 0,
        note_100 integer not null default 0,
        note_500 integer not null default 0,
        note_1000 integer not null default 0,
        note_5000 integer not null default 0,
        withdrawal_total real not null default 0,
        created_at text not null
      );
      create index if not exists till_withdrawals_tenant_id_idx on till_withdrawals (tenant_id);
      create index if not exists till_withdrawals_till_session_id_idx on till_withdrawals (till_session_id);
    `,
  },
  {
    id: "026_till_withdrawal_kind",
    sql: `
      alter table till_withdrawals add column kind text not null default 'full';
    `,
  },
  {
    id: "027_activity_log_pending",
    sql: `
      create table if not exists activity_log_pending (
        id text primary key,
        payload text not null,
        created_at text not null
      );
    `,
  },
  {
    id: "028_supervisor_totp_display_name",
    sql: `
      alter table supervisor_totp add column display_name text not null default '';
    `,
  },
  {
    id: "029_activity_logs_local",
    sql: `
      create table if not exists activity_logs (
        id text primary key,
        event_type text not null,
        actor_user_id text not null,
        actor_name text not null,
        supervisor_user_id text,
        supervisor_name text,
        subject_user_id text,
        subject_name text,
        summary text not null,
        metadata text not null default '{}',
        created_at text not null,
        synced_at text
      );
      create index if not exists activity_logs_created_at_idx on activity_logs (created_at desc);
    `,
  },
  {
    id: "030_sale_discount_foc",
    sql: `
      alter table product_skus add column sale_discount_percent real not null default 0;
      alter table sale_lines add column discount_percent real not null default 0;
      alter table sale_lines add column foc_quantity real not null default 0;
    `,
  },
  {
    id: "031_sale_returns",
    sql: `
      create table if not exists sale_returns (
        id text primary key,
        tenant_id text not null,
        return_number text not null,
        sale_id text not null,
        warehouse_id text not null,
        return_date text not null,
        status text not null default 'POSTED',
        subtotal real not null default 0,
        gst_rate real not null default 0,
        gst_amount real not null default 0,
        sales_tax_rate real not null default 0,
        sales_tax_amount real not null default 0,
        refund_total real not null default 0,
        refund_method text not null default 'CASH',
        notes text not null default '',
        processed_by text,
        created_at text not null,
        updated_at text not null,
        sync_status text not null default 'synced',
        server_updated_at text,
        unique (tenant_id, return_number)
      );
      create index if not exists sale_returns_sale_id_idx on sale_returns (sale_id);
      create index if not exists sale_returns_return_date_idx on sale_returns (return_date);
      create table if not exists sale_return_lines (
        id text primary key,
        tenant_id text not null,
        sale_return_id text not null,
        sale_line_id text not null,
        product_sku_id text not null,
        quantity real not null,
        unit_price real not null default 0,
        discount_percent real not null default 0,
        line_total real not null default 0,
        sell_unit text not null default 'pc',
        barcode text,
        created_at text not null,
        updated_at text not null
      );
      create index if not exists sale_return_lines_return_id_idx on sale_return_lines (sale_return_id);
      create index if not exists sale_return_lines_sale_line_id_idx on sale_return_lines (sale_line_id);
    `,
  },
  {
    id: "032_sale_returns_processed_by_name",
    sql: `alter table sale_returns add column processed_by_name text;`,
  },
  {
    id: "033_till_sessions_till_name",
    sql: `
      alter table till_sessions add column till_name text not null default '';
      update till_sessions
      set till_name = trim(user_name) || ' till'
      where till_name = '' and trim(user_name) != '';
    `,
  },
  {
    id: "034_sale_line_quantity_corrected",
    sql: `
      alter table sale_lines add column quantity_corrected integer not null default 0;
    `,
  },
  {
    id: "035_pending_return_vouchers",
    sql: `
      alter table sale_returns add column issued_by text;
      alter table sale_returns add column issued_by_name text;
      alter table sale_returns add column refunded_by text;
      alter table sale_returns add column refunded_by_name text;
      alter table sale_returns add column refunded_at text;
      alter table sale_returns add column applied_to_sale_id text;
      alter table sale_returns add column completion_mode text;
      update sale_returns set issued_by = processed_by where issued_by is null and processed_by is not null;
      update sale_returns set status = 'COMPLETED' where status = 'POSTED';
    `,
  },
  {
    id: "036_document_counters",
    sql: `
      create table if not exists document_counters (
        document_type text not null,
        device_id text not null,
        next_value integer not null default 1,
        primary key (document_type, device_id)
      );
    `,
  },
  {
    id: "037_gr_item_line_taxes",
    sql: `
      alter table goods_receipt_items add column sale_tax real not null default 0;
      alter table goods_receipt_items add column adv_tax real not null default 0;
      alter table goods_receipt_items add column gst real not null default 0;
    `,
  },
  {
    id: "038_product_sku_gst_percent",
    sql: `
      alter table product_skus add column gst_percent real not null default 0;
    `,
  },
  {
    id: "039_sale_line_gst_percent",
    sql: `
      alter table sale_lines add column gst_percent real not null default 0;
    `,
  },
  {
    id: "041_fbr_digital_invoicing",
    sql: `-- columns added in after()`,
    after: (db) => {
      const add = (table: string, column: string, ddl: string) => {
        const cols = (
          db.prepare(`pragma table_info(${table})`).all() as { name: string }[]
        ).map((c) => c.name);
        if (!cols.includes(column)) {
          db.exec(`alter table ${table} add column ${ddl}`);
        }
      };
      add("product_skus", "hs_code", "hs_code text");
      add("sale_lines", "hs_code", "hs_code text");
      add("sales", "fbr_invoice_number", "fbr_invoice_number text");
      add("sales", "fbr_status", "fbr_status text not null default 'pending'");
      add("sales", "fbr_error", "fbr_error text");
      add("sales", "fbr_submitted_at", "fbr_submitted_at text");
      add("sales", "fbr_seller_ntn", "fbr_seller_ntn text");
    },
  },
  {
    id: "042_vendor_ledger",
    sql: `
      alter table goods_receipts add column amount_paid real not null default 0;
      update goods_receipts set amount_paid = total;
      create table if not exists vendor_ledger_entries (
        id text primary key,
        tenant_id text not null,
        vendor_id text not null,
        entry_type text not null,
        amount real not null,
        goods_receipt_id text,
        receipt_number text,
        note text not null default '',
        occurred_at text not null,
        created_at text not null,
        updated_at text not null,
        sync_status text not null default 'synced',
        server_updated_at text
      );
      create index if not exists vendor_ledger_entries_tenant_vendor_idx
        on vendor_ledger_entries (tenant_id, vendor_id);
      create index if not exists vendor_ledger_entries_goods_receipt_id_idx
        on vendor_ledger_entries (goods_receipt_id);
    `,
  },
  {
    id: "040_products_import_key",
    sql: `-- column added in after()`,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(products)").all() as { name: string }[]
      ).map((c) => c.name);
      if (!cols.includes("import_key")) {
        db.exec(`alter table products add column import_key text`);
      }
      db.exec(
        `create unique index if not exists products_tenant_import_key_idx
         on products (tenant_id, import_key)
         where import_key is not null and import_key != ''`,
      );
    },
  },
  {
    id: "043_cash_expenses",
    sql: `
      create table if not exists cash_expenses (
        id text primary key,
        tenant_id text not null,
        recorded_by_user_id text not null,
        recorded_by_name text not null default '',
        category text not null,
        amount real not null,
        note text not null default '',
        occurred_at text not null,
        created_at text not null,
        updated_at text not null,
        sync_status text not null default 'synced',
        server_updated_at text
      );
      create index if not exists cash_expenses_tenant_id_idx
        on cash_expenses (tenant_id);
      create index if not exists cash_expenses_recorded_by_idx
        on cash_expenses (tenant_id, recorded_by_user_id);
      create index if not exists cash_expenses_occurred_at_idx
        on cash_expenses (tenant_id, occurred_at);
    `,
  },
  {
    id: "044_manager_drawer_openings",
    sql: `
      create table if not exists manager_drawer_openings (
        id text primary key,
        tenant_id text not null,
        manager_user_id text not null,
        manager_name text not null default '',
        amount real not null,
        opened_by_user_id text not null,
        opened_by_name text not null default '',
        opened_at text not null,
        created_at text not null,
        updated_at text not null,
        sync_status text not null default 'synced',
        server_updated_at text
      );
      create index if not exists manager_drawer_openings_tenant_id_idx
        on manager_drawer_openings (tenant_id);
      create index if not exists manager_drawer_openings_manager_idx
        on manager_drawer_openings (tenant_id, manager_user_id);
    `,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(till_sessions)").all() as { name: string }[]
      ).map((c) => c.name);
      if (!cols.includes("funded_by_user_id")) {
        db.exec(
          `alter table till_sessions add column funded_by_user_id text`,
        );
      }
      db.exec(
        `create index if not exists till_sessions_funded_by_idx
         on till_sessions (tenant_id, funded_by_user_id)`,
      );
    },
  },
  {
    id: "045_manager_drawer_submissions",
    sql: `
      create table if not exists manager_drawer_submissions (
        id text primary key,
        tenant_id text not null,
        manager_user_id text not null,
        manager_name text not null default '',
        amount real not null,
        submitted_at text not null,
        created_at text not null,
        updated_at text not null,
        sync_status text not null default 'synced',
        server_updated_at text
      );
      create index if not exists manager_drawer_submissions_tenant_id_idx
        on manager_drawer_submissions (tenant_id);
      create index if not exists manager_drawer_submissions_manager_idx
        on manager_drawer_submissions (tenant_id, manager_user_id);
      create index if not exists manager_drawer_submissions_submitted_at_idx
        on manager_drawer_submissions (tenant_id, submitted_at);
    `,
  },
  {
    id: "046_soft_delete",
    sql: `select 1;`,
    after: (db) => {
      for (const table of [
        "brands",
        "categories",
        "vendor_groups",
        "warehouses",
        "products",
        "product_skus",
        "vendors",
      ]) {
        const cols = (
          db.prepare(`pragma table_info(${table})`).all() as { name: string }[]
        ).map((c) => c.name);
        if (!cols.includes("deleted_at")) {
          db.exec(`alter table ${table} add column deleted_at text`);
        }
      }
    },
  },
  {
    id: "047_owner_cash_entries",
    sql: `
      create table if not exists owner_cash_entries (
        id text primary key,
        tenant_id text not null,
        recorded_by_user_id text not null,
        recorded_by_name text not null default '',
        amount real not null,
        note text not null default '',
        recorded_at text not null,
        created_at text not null,
        updated_at text not null,
        sync_status text not null default 'synced',
        server_updated_at text
      );
      create index if not exists owner_cash_entries_tenant_id_idx
        on owner_cash_entries (tenant_id);
      create index if not exists owner_cash_entries_recorded_by_idx
        on owner_cash_entries (tenant_id, recorded_by_user_id);
    `,
  },
  {
    id: "048_vendor_payment_method",
    sql: `-- columns added in after()`,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(vendor_ledger_entries)").all() as {
          name: string;
        }[]
      ).map((column) => column.name);
      if (!cols.includes("payment_method")) {
        db.exec(
          `alter table vendor_ledger_entries add column payment_method text`,
        );
      }
      if (!cols.includes("reference_number")) {
        db.exec(
          `alter table vendor_ledger_entries add column reference_number text`,
        );
      }
    },
  },
  {
    id: "049_supervisor_totp_role",
    sql: `-- column added in after()`,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(supervisor_totp)").all() as {
          name: string;
        }[]
      ).map((column) => column.name);
      if (cols.length > 0 && !cols.includes("role_key")) {
        db.exec(
          `alter table supervisor_totp add column role_key text not null default ''`,
        );
      }
    },
  },
  {
    id: "050_product_sku_sale_type",
    sql: `-- column added in after()`,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(product_skus)").all() as { name: string }[]
      ).map((c) => c.name);
      if (!cols.includes("sale_type")) {
        db.exec(
          `alter table product_skus add column sale_type text not null default 'Goods at standard rate (default)'`,
        );
      }
    },
  },
  {
    id: "052_supervisor_totp_owner_approver",
    sql: `-- column added in after()`,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(supervisor_totp)").all() as {
          name: string;
        }[]
      ).map((column) => column.name);
      if (cols.length > 0 && !cols.includes("owner_approver")) {
        db.exec(
          `alter table supervisor_totp add column owner_approver integer not null default 0`,
        );
      }
    },
  },
  {
    id: "051_till_cash_injections",
    sql: `
      create table if not exists till_cash_injections (
        id text primary key,
        tenant_id text not null,
        till_session_id text not null,
        funded_by_user_id text not null,
        funded_by_name text not null default '',
        injected_by_user_id text not null,
        injected_by_name text not null default '',
        amount real not null,
        created_at text not null
      );
      create index if not exists till_cash_injections_tenant_id_idx
        on till_cash_injections (tenant_id);
      create index if not exists till_cash_injections_till_session_id_idx
        on till_cash_injections (till_session_id);
      create index if not exists till_cash_injections_funded_by_user_id_idx
        on till_cash_injections (tenant_id, funded_by_user_id);
    `,
  },
  {
    id: "053_drawer_submission_status",
    sql: `-- columns added in after()`,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(manager_drawer_submissions)").all() as {
          name: string;
        }[]
      ).map((column) => column.name);
      if (cols.length === 0) return;
      if (!cols.includes("status")) {
        db.exec(
          `alter table manager_drawer_submissions add column status text not null default 'accepted'`,
        );
      }
      if (!cols.includes("resolved_at")) {
        db.exec(
          `alter table manager_drawer_submissions add column resolved_at text`,
        );
      }
      if (!cols.includes("resolved_by_user_id")) {
        db.exec(
          `alter table manager_drawer_submissions add column resolved_by_user_id text`,
        );
      }
      if (!cols.includes("resolved_by_name")) {
        db.exec(
          `alter table manager_drawer_submissions add column resolved_by_name text not null default ''`,
        );
      }
      db.exec(
        `create index if not exists manager_drawer_submissions_pending_idx
           on manager_drawer_submissions (tenant_id, status)
           where status = 'pending'`,
      );
    },
  },
  {
    id: "054_till_withdrawal_reason",
    sql: `-- column added in after()`,
    after: (db) => {
      const cols = (
        db.prepare("pragma table_info(till_withdrawals)").all() as {
          name: string;
        }[]
      ).map((column) => column.name);
      if (cols.length === 0) return;
      if (!cols.includes("reason")) {
        db.exec(`alter table till_withdrawals add column reason text`);
      }
    },
  },
  {
    id: "055_inventory_adjustments",
    sql: `
create table if not exists inventory_adjustments (
  id text primary key,
  tenant_id text not null,
  warehouse_id text not null,
  product_sku_id text not null,
  location text not null,
  quantity real not null,
  reason text not null,
  created_by_user_id text,
  approved_by_user_id text,
  created_at text not null,
  sync_status text not null default 'synced',
  server_updated_at text
);
create index if not exists inventory_adjustments_tenant_id_idx
  on inventory_adjustments (tenant_id);
create index if not exists inventory_adjustments_product_sku_id_idx
  on inventory_adjustments (product_sku_id);
create index if not exists inventory_adjustments_warehouse_id_idx
  on inventory_adjustments (warehouse_id);
`,
  },
];

export function runLocalMigrations(db: Database.Database): void {
  db.exec(`
    create table if not exists schema_migrations (
      id text primary key,
      applied_at text not null default (datetime('now'))
    );
  `);

  const applied = new Set(
    db
      .prepare("select id from schema_migrations")
      .all()
      .map((row) => (row as { id: string }).id),
  );

  const insert = db.prepare(
    "insert into schema_migrations (id) values (@id)",
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    const run = db.transaction(() => {
      db.exec(migration.sql);
      migration.after?.(db);
      insert.run({ id: migration.id });
    });
    run();
  }
}
