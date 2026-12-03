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
            "rounded-lg px-4 py-3 text-sm leading-5 shadow-[0_10px_24px_-16px_oklch(0.22_0.025_250/0.35)]",
            item.kind === "error"
              ? "bg-destructive text-destructive-foreground"
              : "bg-success text-success-foreground",
          )}
        >
          {item.message}
        </div>
      ))}
    </div>
  );
}
