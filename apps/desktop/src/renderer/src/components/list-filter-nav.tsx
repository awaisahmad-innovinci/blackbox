import type { ReactNode } from "react";
import { Button } from "@blackbox/ui/button";
import { cn } from "@blackbox/ui/lib/utils";
import {
  handleEnterNavKeyDown,
  handleEnterPickerFocus,
} from "@blackbox/ui/lib/form-keyboard";

export const FILTER_SELECT_CLASS =
  "border-input bg-card h-9 rounded-xl border px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function filterSelectProps(): {
  "data-enter-picker": "";
  onFocus: typeof handleEnterPickerFocus;
} {
  return {
    "data-enter-picker": "",
    onFocus: handleEnterPickerFocus,
  };
}

export function filterDateProps(): {
  "data-enter-picker": "";
  onFocus: typeof handleEnterPickerFocus;
} {
  return {
    "data-enter-picker": "",
    onFocus: handleEnterPickerFocus,
  };
}

export function ListFilterNav({
  children,
  className,
  onClear,
}: {
  children: ReactNode;
  className?: string;
  /** Shows a "Clear filters" button when given (pass null while no filter is set). */
  onClear?: (() => void) | null;
}) {
  return (
    <div
      data-enter-nav=""
      className={cn("flex flex-wrap gap-3", className)}
      onKeyDown={handleEnterNavKeyDown}
    >
      {children}
      {onClear ? (
        <Button type="button" size="sm" variant="outline" className="h-9" onClick={onClear}>
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}
