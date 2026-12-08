"use client";

import { useEffect, useState } from "react";
import { cn } from "@blackbox/ui/lib/utils";
import { subscribeToasts, type ToastRecord } from "@blackbox/ui/notify";

export function Toaster() {
  const [items, setItems] = useState<ToastRecord[]>([]);

  useEffect(() => subscribeToasts(setItems), []);

  if (items.length === 0) return null;

  return (
    <div
      data-slot="toaster"
      className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(100%-2rem,22rem)] flex-col gap-2"
      aria-live="polite"
    >
      {items.map((item) => (
        <div
          key={item.id}
          role={item.kind === "error" ? "alert" : "status"}
          className={cn(
            "rounded-lg border-y border-r border-border border-l-2 bg-card px-4 py-3 text-sm leading-5 text-foreground shadow-[0_8px_20px_-14px_oklch(0.22_0.025_250/0.28)]",
            item.kind === "error"
              ? "border-l-destructive"
              : "border-l-success",
          )}
        >
          {item.message}
        </div>
      ))}
    </div>
  );
}
