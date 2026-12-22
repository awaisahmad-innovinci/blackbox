import { useEffect, useRef, useState } from "react";
import { businessDateIso, toCsv } from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { downloadTextFile } from "@renderer/lib/download-file";

type Page<T> = { items: T[]; total: number };

/** Local list queries cap pageSize at 100, so walk every page of the current filter. */
async function fetchAllPages<T>(load: (page: number, pageSize: number) => Promise<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    const res = await load(page, 100);
    rows.push(...res.items);
    if (res.items.length === 0 || rows.length >= res.total) return rows;
  }
}

/**
 * "Download CSV" for a list page: exports every row of the current filter, not just the visible page.
 * Ctrl+E does the same. `columns` keys are fields of the list item.
 */
export function ExportCsvButton<T extends object>({
  name,
  columns,
  load,
}: {
  name: string;
  columns: { key: keyof T & string; label: string }[];
  load: (page: number, pageSize: number) => Promise<Page<T>>;
}) {
  const [busy, setBusy] = useState(false);
  const run = useRef<() => void>(() => undefined);

  run.current = () => {
    if (busy) return;
    setBusy(true);
    void fetchAllPages(load)
      .then((rows) =>
        downloadTextFile(`${name}_${businessDateIso()}.csv`, toCsv(columns, rows as Record<string, unknown>[])),
      )
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.key.toLowerCase() !== "e") return;
      if (document.querySelector("[role=dialog]")) return;
      event.preventDefault();
      run.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run.current()} title="Download CSV (Ctrl+E)">
      {busy ? "Downloading…" : "Download CSV"} <kbd className="ml-1 text-[10px] opacity-60">Ctrl+E</kbd>
    </Button>
  );
}
