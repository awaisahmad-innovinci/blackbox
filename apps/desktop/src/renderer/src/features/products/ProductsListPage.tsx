import { ExportCsvButton } from "@renderer/components/export-csv-button";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type {
  Brand,
  Category,
  EntityStatusFilter,
  ProductListItem,
} from "@blackbox/shared";
import { PRODUCT_TYPE_LABELS } from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { Input } from "@blackbox/ui/input";
import { Skeleton } from "@blackbox/ui/skeleton";
import { ApiError } from "@renderer/lib/api/client";
import {
  resolveDataSourceMode,
  type DataSourceMode,
} from "@renderer/lib/local-db/data-source";
import {
  loadBrands,
  loadCategories,
  loadProducts,
} from "@renderer/lib/local-db/entity-source";
import { useSyncDataVersion } from "@renderer/lib/sync/sync-status";
import {
  KEYBOARD_HINT_LIST_ROWS,
  KEYBOARD_HINT_NEW,
  KeyboardHints,
} from "@renderer/components/keyboard-hints";
import { ListTableLink, ListTableRow } from "@renderer/components/list-table-row";
import { usePageKeyboard } from "@renderer/lib/use-page-keyboard";
import {
  FILTER_SELECT_CLASS,
  filterSelectProps,
  ListFilterNav,
} from "@renderer/components/list-filter-nav";
import { barcodeScanInputProps, useBarcodeScanTarget } from "@renderer/lib/barcode-scan";
import {
  DEFAULT_LIST_PAGE_SIZE,
  ListPagination,
  useResetPageOnFilterChange,
} from "@renderer/components/list-pagination";
import { useNotifyError } from "@blackbox/ui/notify";

export function ProductsListPage() {
  const navigate = useNavigate();
  const dataVersion = useSyncDataVersion();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<EntityStatusFilter | "">("");
  const [brandId, setBrandId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [brands, setBrands] = useState<Brand[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<ProductListItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_LIST_PAGE_SIZE);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [dataSource, setDataSource] = useState<DataSourceMode>("api");
  const searchRef = useRef<HTMLInputElement>(null);

  useBarcodeScanTarget({
    kind: "search",
    enabled: true,
    inputRef: searchRef,
    onScan: setSearch,
  });

  usePageKeyboard({
    onNew: () => navigate("/products/new"),
  });

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const mode = await resolveDataSourceMode();
      if (cancelled) return;
      setDataSource(mode);
      try {
        setBrands(await loadBrands("active"));
        setCategories(await loadCategories("active"));
      } catch {
        /* filters optional */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dataVersion]);

  useResetPageOnFilterChange(setPage, [
    search,
    status,
    brandId,
    categoryId,
  ]);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      setLoading(true);
      setError(null);
      void (async () => {
        try {
          const mode = await resolveDataSourceMode();
          if (cancelled) return;
          setDataSource(mode);
          const query = {
            search: search.trim() || undefined,
            status: status || undefined,
            brandId: brandId || undefined,
            categoryId: categoryId || undefined,
            page,
            pageSize,
          };
          const res = await loadProducts(query);
          if (!cancelled) {
            setItems(res.items);
            setTotal(res.total);
          }
        } catch (err: unknown) {
          if (cancelled) return;
          setError(
            err instanceof ApiError ? err.message : "Failed to load products",
          );
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [search, status, brandId, categoryId, dataVersion, page, pageSize]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Products</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Catalog items and SKUs for this store.
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            {dataSource === "local"
              ? "Showing local data"
              : "Showing API data"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportCsvButton
            name="products"
            columns={[
              { key: "productCode", label: "Code" },
              { key: "name", label: "Product" },
              { key: "brandName", label: "Brand" },
              { key: "categoryName", label: "Category" },
              { key: "productType", label: "Type" },
              { key: "status", label: "Status" },
              { key: "skuCount", label: "SKUs" },
              { key: "totalAvailable", label: "Qty available" },
              { key: "supplierCount", label: "Suppliers" },
            ]}
            load={(page, pageSize) =>
              loadProducts({
                search: search.trim() || undefined,
                status: status || undefined,
                brandId: brandId || undefined,
                categoryId: categoryId || undefined,
                page,
                pageSize,
              })
            }
          />
          <Button onClick={() => navigate("/products/new")}>+ Add Product</Button>
        </div>
      </div>

      <ListFilterNav
        onClear={
          search !== "" ||
          status !== "" ||
          brandId !== "" ||
          categoryId !== ""
            ? () => {
                setSearch("");
                setStatus("");
                setBrandId("");
                setCategoryId("");
              }
            : null
        }
      >
        <Input
          ref={searchRef}
          {...barcodeScanInputProps()}
          className="max-w-xs"
          placeholder="Search name, SKU, barcode, brand…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className={FILTER_SELECT_CLASS}
          {...filterSelectProps()}
          value={status}
          onChange={(e) => setStatus(e.target.value as EntityStatusFilter | "")}
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
        <select
          className={FILTER_SELECT_CLASS}
          {...filterSelectProps()}
          value={brandId}
          onChange={(e) => setBrandId(e.target.value)}
        >
          <option value="">All brands</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <select
          className={FILTER_SELECT_CLASS}
          {...filterSelectProps()}
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </ListFilterNav>

      {error ? (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
        >
          {error}
        </div>
      ) : null}

      <div className="border-border overflow-hidden rounded-lg border">
        <table className="bb-table w-full text-left text-sm">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Brand</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">Type</th>
              <th className="px-4 py-3 font-medium">SKUs</th>
              <th className="px-4 py-3 font-medium">Available</th>
              <th className="px-4 py-3 font-medium">Suppliers</th>
              <th className="px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {loading && items.length === 0 ? (
              <tr className="border-border border-t">
                <td colSpan={8} className="px-4 py-4">
                  <Skeleton className="h-8 w-full" />
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr className="border-border border-t">
                <td
                  colSpan={8}
                  className="text-muted-foreground px-4 py-8 text-center"
                >
                  No products found.
                </td>
              </tr>
            ) : (
              items.map((p) => (
                <ListTableRow
                  key={p.id}
                  onActivate={() => navigate(`/products/${p.id}`)}
                >
                  <td className="px-4 py-3">
                    <ListTableLink
                      to={`/products/${p.id}`}
                      className="text-primary font-medium hover:underline"
                    >
                      {p.name}
                    </ListTableLink>
                  </td>
                  <td className="px-4 py-3">{p.brandName || "—"}</td>
                  <td className="px-4 py-3">{p.categoryName || "—"}</td>
                  <td className="px-4 py-3">
                    {PRODUCT_TYPE_LABELS[p.productType]}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{p.skuCount}</td>
                  <td className="px-4 py-3 tabular-nums">{p.totalAvailable}</td>
                  <td className="px-4 py-3 tabular-nums">{p.supplierCount}</td>
                  <td className="px-4 py-3 capitalize">
                    {p.deletedAt ? "Deleted" : p.status}
                  </td>
                </ListTableRow>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ListPagination
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(1);
        }}
      />
      <KeyboardHints hints={[KEYBOARD_HINT_NEW, KEYBOARD_HINT_LIST_ROWS]} />
    </div>
  );
}
