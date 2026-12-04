import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@blackbox/ui/badge";

const STATUS_VARIANT: Record<string, "success" | "warning" | "info" | "secondary" | "destructive"> = {
  active: "success",
  posted: "success",
  received: "success",
  completed: "success",
  settled: "success",
  accepted: "success",
  paid: "success",
  submitted: "info",
  sent: "info",
  pending: "warning",
  partially_received: "warning",
  held: "warning",
  draft: "secondary",
  inactive: "secondary",
  cancelled: "destructive",
  deleted: "destructive",
  void: "destructive",
  voided: "destructive",
  rejected: "destructive",
};

/** Coloured status pill: green done/active, amber waiting, grey draft/off, red cancelled/deleted. */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const key = status.trim().toLowerCase();
  const label = key.replaceAll("_", " ");
  return (
    <Badge variant={STATUS_VARIANT[key] ?? "secondary"} className={`capitalize ${className ?? ""}`}>
      {label}
    </Badge>
  );
}

/**
 * Shared top of every detail page: back link, title + status, grey subtitle, buttons on the right.
 * Keeps `h1 + p` so the print styles still apply.
 */
export function DetailHeader({
  backTo,
  backLabel,
  title,
  status,
  subtitle,
  above,
  children,
}: {
  /** Where "Back" goes; omit to go to the previous screen. */
  backTo?: string;
  backLabel?: string;
  title: ReactNode;
  status?: string | null;
  subtitle?: ReactNode;
  /** Small line above the title, e.g. a parent product link. */
  above?: ReactNode;
  /** Action buttons. */
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="no-print text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
        onClick={() => (backTo ? navigate(backTo) : navigate(-1))}
      >
        <ArrowLeft className="size-4" aria-hidden />
        {backLabel ? `Back to ${backLabel}` : "Back"}
      </button>
      {above ? <div className="no-print text-sm">{above}</div> : null}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
            {title}
            {status ? <StatusBadge status={status} /> : null}
          </h1>
          {subtitle ? <p className="text-muted-foreground mt-1 text-sm">{subtitle}</p> : null}
        </div>
        {children ? <div className="no-print flex flex-wrap items-center gap-2">{children}</div> : null}
      </div>
    </div>
  );
}
