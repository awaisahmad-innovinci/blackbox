#!/usr/bin/env bash
# Backfill product_skus.sale_type for Innovinci from docs CSV (match on sku).
# Usage: DATABASE_URL='postgresql://...' ./scripts/backfill-innovinci-product-sku-sale-type.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CSV="$ROOT/docs/Black_Box_Data_Sheet_-_07_product_skus_with_sales_type.csv"
TENANT_ID="${INNOVINCI_TENANT_ID:-edce385b-3d8c-48e5-ab96-cecd3e850584}"
STANDARD="Goods at standard rate (default)"
THIRD="3rd Schedule Goods"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required" >&2
  exit 1
fi

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
python3 - "$CSV" "$TMP" "$STANDARD" "$THIRD" <<'PY'
import csv, sys
csv_path, out_path, standard, third = sys.argv[1:5]
with open(out_path, "w", newline="", encoding="utf-8") as out:
    w = csv.writer(out)
    w.writerow(["sku", "sale_type"])
    with open(csv_path, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            sku = (row.get("sku") or "").strip()
            if not sku:
                continue
            raw = (row.get("sales_type") or "").strip()
            w.writerow([sku, third if raw == third else standard])
PY

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<SQL
CREATE TEMP TABLE sku_sale_type_backfill (sku text, sale_type text);
\\copy sku_sale_type_backfill(sku, sale_type) FROM '$TMP' WITH (FORMAT csv, HEADER true);
UPDATE product_skus ps
SET sale_type = t.sale_type
FROM sku_sale_type_backfill t
WHERE ps.tenant_id = '$TENANT_ID'::uuid AND ps.sku = t.sku;
SELECT 'by_sale_type' AS report, sale_type, count(*) FROM product_skus
WHERE tenant_id = '$TENANT_ID'::uuid GROUP BY sale_type ORDER BY sale_type;
SELECT 'db_skus_no_csv' AS report, count(*) FROM product_skus ps
WHERE ps.tenant_id = '$TENANT_ID'::uuid
  AND NOT EXISTS (SELECT 1 FROM sku_sale_type_backfill t WHERE t.sku = ps.sku);
SELECT 'csv_not_in_db' AS report, count(*) FROM sku_sale_type_backfill t
WHERE NOT EXISTS (
  SELECT 1 FROM product_skus ps
  WHERE ps.tenant_id = '$TENANT_ID'::uuid AND ps.sku = t.sku
);
SQL