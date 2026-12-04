import { useEffect, useRef } from "react";

/**
 * Remembers rows the user ticked in item pickers, so picks made under an
 * earlier search are still added after the search text changes.
 * `snapshot` can store extra data (e.g. stock balance) taken at pick time;
 * return null to keep the previous snapshot.
 */
export function usePickedRows<T extends { id: string }>(
  results: T[],
  selectedIds: string[],
  snapshot?: (row: T) => T | null,
): (isDisabled: (row: T) => boolean) => T[] {
  const picked = useRef(new Map<string, T>());

  useEffect(() => {
    const map = picked.current;
    for (const id of [...map.keys()]) {
      if (!selectedIds.includes(id)) map.delete(id);
    }
    for (const row of results) {
      if (!selectedIds.includes(row.id)) continue;
      const snap = snapshot ? snapshot(row) : row;
      if (snap) map.set(row.id, snap);
    }
  });

  return (isDisabled) =>
    selectedIds.flatMap((id) => {
      const row = results.find((r) => r.id === id);
      if (row) return isDisabled(row) ? [] : [row];
      const prev = picked.current.get(id);
      return prev ? [prev] : [];
    });
}
