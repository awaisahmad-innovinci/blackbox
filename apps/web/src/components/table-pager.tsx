import { Button } from "@blackbox/ui/button";

type TablePagerProps = {
  page: number;
  pageSize: number;
  total: number;
  /** Noun in the summary line, e.g. "payments" or "events". */
  itemLabel: string;
  onPageChange: (page: number) => void;
  pageSizeOptions?: readonly number[];
  onPageSizeChange?: (pageSize: number) => void;
};

export function TablePager({
  page,
  pageSize,
  total,
  itemLabel,
  onPageChange,
  pageSizeOptions,
  onPageSizeChange,
}: TablePagerProps) {
  if (total === 0) return null;

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const showPager = total > pageSize || Boolean(onPageSizeChange);
  if (!showPager) return null;

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
      <p className="text-muted-foreground text-sm">
        Page {page} of {pageCount} ({total} {itemLabel})
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {onPageSizeChange && pageSizeOptions && pageSizeOptions.length > 0 ? (
          <select
            className="border-input bg-background h-8 rounded-md border px-2 text-sm"
            value={pageSize}
            aria-label="Rows per page"
            onChange={(event) => {
              onPageSizeChange(Number(event.target.value));
              onPageChange(1);
            }}
          >
            {pageSizeOptions.map((size) => (
              <option key={size} value={size}>
                {size} per page
              </option>
            ))}
          </select>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pageCount}
          onClick={() => onPageChange(Math.min(pageCount, page + 1))}
        >
          Next
        </Button>
      </div>
    </div>
  );
}