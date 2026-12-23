"use client";

import { useEffect, useState } from "react";
import { resolveReportPeriod, type ReportPeriodPreset } from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";

export type ReportDates = { dateFrom: string; dateTo: string };

const PRESETS: { preset: ReportPeriodPreset; label: string; key: string }[] = [
  { preset: "today", label: "Daily", key: "d" },
  { preset: "week", label: "Weekly", key: "w" },
  { preset: "month", label: "Monthly", key: "m" },
  { preset: "range", label: "Date range", key: "r" },
];

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
}

export function ReportPeriodPicker({
  value,
  onChange,
}: {
  value: ReportDates;
  onChange: (next: ReportDates) => void;
}) {
  const [preset, setPreset] = useState<ReportPeriodPreset | null>("today");

  function pick(next: ReportPeriodPreset) {
    setPreset(next);
    if (next !== "range") onChange(resolveReportPeriod(next));
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || isTyping(event.target)) return;
      if (document.querySelector("[role=dialog]")) return;
      const hit = PRESETS.find((p) => p.key === event.key.toLowerCase());
      if (!hit) return;
      event.preventDefault();
      pick(hit.preset);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Period">
        {PRESETS.map((p) => (
          <Button
            key={p.preset}
            type="button"
            size="sm"
            variant={preset === p.preset ? "default" : "outline"}
            aria-keyshortcuts={p.key.toUpperCase()}
            title={`${p.label} (${p.key.toUpperCase()})`}
            onClick={() => pick(p.preset)}
          >
            {p.label}
            <kbd className="ml-1 text-[10px] opacity-60">{p.key.toUpperCase()}</kbd>
          </Button>
        ))}
      </div>
      {preset === "range" ? (
        <>
          <div className="space-y-1">
            <Label>From</Label>
            <Input
              type="date"
              className="w-auto"
              value={value.dateFrom}
              onChange={(e) => onChange(resolveReportPeriod("range", { ...value, dateFrom: e.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label>To</Label>
            <Input
              type="date"
              className="w-auto"
              value={value.dateTo}
              onChange={(e) => onChange(resolveReportPeriod("range", { ...value, dateTo: e.target.value }))}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}
