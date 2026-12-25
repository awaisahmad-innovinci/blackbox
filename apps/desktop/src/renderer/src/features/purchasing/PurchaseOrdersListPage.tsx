import { ExportCsvButton } from "@renderer/components/export-csv-button";
import { useEffect, useRef, useState } from "react";
import { formatMoney } from "@blackbox/shared";
import { useNavigate } from "react-router-dom";
import type {
  PurchaseOrderListItem,
  PurchaseOrderStatus,
  VendorListItem,
  WarehouseListItem,
} from "@blackbox/shared";
import { PURCHASE_ORDER_STATUSES } from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { Input } from "@blackbox/ui/input";
import { Skeleton } from "@blackbox/ui/skeleton";
import { ApiError } from "@renderer/lib/api/client";
import { purchaseOrdersApi } from "@renderer/lib/api/purchase-orders";
import { loadAllVendors, loadWarehouses } from "@renderer/lib/local-db/entity-source";
import {
  resolveDataSourceMode,
  type DataSourceMode,
} from "@renderer/lib/local-db/data-source";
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
  filterDateProps,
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

export function PurchaseOrdersListPage() {
  const navigate = useNavigate();
  const dataVersion = useSyncDataVersion();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<PurchaseOrderStatus | "">("");
  const [vendorId, setVendorId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [vendors, setVendors] = useState<VendorListItem[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseListItem[]>([]);
  const [items, setItems] = useState<PurchaseOrderListItem[]>([]);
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
    onNew: () => navigate("/purchase-orders/new"),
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
        setVendors(await loadAllVendors({ status: "active" }));
        setWarehouses(await loadWarehouses("all"));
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
    vendorId,
    warehouseId,
    dateFrom,
    dateTo,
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
            vendorId: vendorId || undefined,
            warehouseId: warehouseId || undefined,
            dateFrom: dateFrom || undefined,
            dateTo: dateTo || undefined,
            page,
            pageSize,
          };
          const res =
            mode === "local" && window.blackbox?.localDb?.listPurchaseOrders
              ? await window.blackbox.localDb.listPurchaseOrders(query)
              : await purchaseOrdersApi.list(query);
          if (!cancelled) {
            setItems(res.items);
            setTotal(res.total);
          }
        } catch (err: unknown) {
          if (cancelled) return;
          setError(
            err instanceof ApiError
              ? err.message
              : "Failed to load purchase orders",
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
  }, [
    search,
    status,
    vendorId,
    warehouseId,
    dateFrom,
    dateTo,
    dataVersion,
    page,
    pageSize,
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Purchase Orders
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Draft, submit, and track orders to suppliers.
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            {dataSource === "local"
              ? "Showing local data"
              : "Showing API data"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportCsvButton
            name="purchase-orders"
            columns={[
              { key: "poNumber", label: "PO number" },
              { key: "orderDate", label: "Order date" },
              { key: "expectedDate", label: "Expected" },
              { key: "vendorName", label: "Vendor" },
              { key: "warehouseName", label: "Warehouse" },
              { key: "status", label: "Status" },
              { key: "itemCount", label: "Items" },
              { key: "total", label: "Total" },
            ]}
            load={(page, pageSize) => {
              const query = {
                search: search.trim() || undefined,
                status: status || undefined,
                vendorId: vendorId || undefined,
                warehouseId: warehouseId || undefined,
                dateFrom: dateFrom || undefined,
                dateTo: dateTo || undefined,
                page,
                pageSize,
              };
              return dataSource === "local" && window.blackbox?.localDb?.listPurchaseOrders
                ? window.blackbox.localDb.listPurchaseOrders(query)
                : purchaseOrdersApi.list(query);
            }}
          />
          <Button onClick={() => navigate("/purchase-orders/new")}>
            + Create Purchase Order
          </Button>
        </div>
      </div>

      <ListFilterNav
        onClear={
          search !== "" ||
          status !== "" ||
          vendorId !== "" ||
          warehouseId !== "" ||
          dateFrom !== "" ||
          dateTo !== ""
            ? () => {
                setSearch("");
                setStatus("");
                setVendorId("");
                setWarehouseId("");
                setDateFrom("");
                setDateTo("");
              }
            : null
        }
      >
        <Input
          ref={searchRef}
          {...barcodeScanInputProps()}
          className="max-w-xs"
          placeholder="Search PO / vendor…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className={FILTER_SELECT_CLASS}
          {...filterSelectProps()}
          value={status}
          onChange={(e) =>
            setStatus(e.target.value as PurchaseOrderStatus | "")
          }
        >
          <option value="">All statuses</option>
          {PURCHASE_ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.charAt(0) + s.slice(1).toLowerCase().replaceAll("_", " ")}
            </option>
          ))}
        </select>
        <select
          className={FILTER_SELECT_CLASS}
          {...filterSelectProps()}
          value={vendorId}
          onChange={(e) => setVendorId(e.target.value)}
        >
          <option value="">All vendors</option>
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        <select
          className={FILTER_SELECT_CLASS}
          {...filterSelectProps()}
          value={warehouseId}
          onChange={(e) => setWarehouseId(e.target.value)}
        >
          <option value="">All warehouses</option>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
        <Input
          type="date"
          className="w-auto"
          {...filterDateProps()}
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label="From date"
          title="From date"
        />
        <Input
          type="date"
          className="w-auto"
          {...filterDateProps()}
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label="To date"
          title="To date"
        />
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
              <th className="px-4 py-3 font-medium">PO Number</th>
              <th className="px-4 py-3 font-medium">Vendor</th>
              <th className="px-4 py-3 font-medium">Warehouse</th>
              <th className="px-4 py-3 font-medium">Date</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {loading && items.length === 0 ? (
              <tr className="border-border border-t">
                <td colSpan={6} className="px-4 py-4">
                  <Skeleton className="h-8 w-full" />
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr className="border-border border-t">
                <td
                  colSpan={6}
                  className="text-muted-foreground px-4 py-8 text-center"
                >
                  No purchase orders found.
                </td>
              </tr>
            ) : (
              items.map((po) => (
                <ListTableRow
                  key={po.id}
                  onActivate={() => navigate(`/purchase-orders/${po.id}`)}
                >
                  <td className="px-4 py-3">
                    <ListTableLink
                      to={`/purchase-orders/${po.id}`}
                      className="text-primary font-medium hover:underline"
                    >
                      {po.poNumber}
                    </ListTableLink>
                  </td>
                  <td className="px-4 py-3">{po.vendorName}</td>
                  <td className="px-4 py-3">{po.warehouseName}</td>
                  <td className="px-4 py-3">{po.orderDate}</td>
                  <td className="px-4 py-3">
                    {po.status.replaceAll("_", " ")}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatMoney(po.total)}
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
