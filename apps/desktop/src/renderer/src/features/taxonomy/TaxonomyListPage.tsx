import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { EntityStatus, EntityStatusFilter } from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { Input } from "@blackbox/ui/input";
import { Skeleton } from "@blackbox/ui/skeleton";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import type { DataSourceMode } from "@renderer/lib/local-db/data-source";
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
  paginateClientSlice,
  useResetPageOnFilterChange,
} from "@renderer/components/list-pagination";
import { useNotifyError } from "@blackbox/ui/notify";

export type TaxonomyRow = {
  id: string;
  name: string;
  description: string;
  status: EntityStatus;
  deletedAt?: string | null;
};

export function TaxonomyListPage({
  title,
  subtitle,
  basePath,
  createLabel,
  emptyLabel,
  load,
}: {
  title: string;
  subtitle: string;
  basePath: string;
  createLabel: string;
  emptyLabel: string;
  load: (query: {
    status?: EntityStatusFilter;
    q?: string;
  }) => Promise<{ rows: TaxonomyRow[]; mode: DataSourceMode }>;
}) {
  const navigate = useNavigate();
  const dataVersion = useSyncDataVersion();
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<EntityStatusFilter>("all");
  const [items, setItems] = useState<TaxonomyRow[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_LIST_PAGE_SIZE);
  const [dataSource, setDataSource] = useState<DataSourceMode>("api");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);

  useBarcodeScanTarget({
    kind: "search",
    enabled: true,
    inputRef: searchRef,
    onScan: setSearch,
  });

  usePageKeyboard({
    onNew: () => navigate(`${basePath}/new`),
  });

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useResetPageOnFilterChange(setPage, [search, status]);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      setLoading(true);
      setError(null);
      void load({
        status,
        q: search.trim() || undefined,
      })
        .then((result) => {
          if (cancelled) return;
          setItems(result.rows);
          setDataSource(result.mode);
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setError(getApiErrorMessage(err, `Failed to load ${title.toLowerCase()}`));
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [search, status, load, title, dataVersion]);

  const { slice: pageItems, total } = paginateClientSlice(items, page, pageSize);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-muted-foreground mt-1 text-sm">{subtitle}</p>
          <p className="text-muted-foreground mt-1 text-xs">
            {dataSource === "local" ? "Showing local data" : "Showing API data"}
          </p>
        </div>
        <Button onClick={() => navigate(`${basePath}/new`)}>{createLabel}</Button>
      </div>

      <ListFilterNav
        onClear={
          search !== "" ||
          status !== "all"
            ? () => {
                setSearch("");
                setStatus("all");
              }
            : null
        }
      >
        <Input
          ref={searchRef}
          {...barcodeScanInputProps()}
          className="max-w-xs"
          placeholder="Search name or description…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className={FILTER_SELECT_CLASS}
          {...filterSelectProps()}
          value={status}
          onChange={(e) => setStatus(e.target.value as EntityStatusFilter)}
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="deleted">Deleted</option>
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
              <th className="px-4 py-3 font-medium">Description</th>
              <th className="px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {loading
              ? Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i} className="border-border border-t">
                    <td className="px-4 py-3" colSpan={3}>
                      <Skeleton className="h-5 w-full" />
                    </td>
                  </tr>
                ))
              : null}
            {!loading && items.length === 0 ? (
              <tr className="border-border border-t">
                <td
                  colSpan={3}
                  className="text-muted-foreground px-4 py-8 text-center"
                >
                  {emptyLabel}
                </td>
              </tr>
            ) : null}
            {!loading
              ? pageItems.map((row) => (
                  <ListTableRow
                    key={row.id}
                    onActivate={() => navigate(`${basePath}/${row.id}/edit`)}
                  >
                    <td className="px-4 py-3 font-medium">
                      <ListTableLink
                        to={`${basePath}/${row.id}/edit`}
                        className="text-primary hover:underline"
                      >
                        {row.name}
                      </ListTableLink>
                    </td>
                    <td className="px-4 py-3">
                      {row.description?.trim() || "—"}
                    </td>
                    <td className="px-4 py-3 capitalize">
                      {row.deletedAt ? "Deleted" : row.status}
                    </td>
                  </ListTableRow>
                ))
              : null}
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
