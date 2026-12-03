import { Link } from "react-router-dom";
import { Button } from "@blackbox/ui/button";
import { useSession } from "@renderer/lib/session/context";
import { useSalesAccess } from "@renderer/lib/use-sales-access";

export function DashboardHeaderActions() {
  const { user } = useSession();
  const {
    cashierOnly,
    showManagerDashboard,
    canAccessStockOverview,
  } = useSalesAccess();
  const isOwner = user?.permissions.includes("web.access") ?? false;

  if (cashierOnly) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to="/sales/till">Open till</Link>
        </Button>
      </div>
    );
  }

  if (showManagerDashboard) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to="/cash-flow">
            {isOwner ? "Fund drawers" : "Cash flow"}
          </Link>
        </Button>
        {canAccessStockOverview ? (
          <Button variant="outline" size="sm" asChild>
            <Link to="/sales/stock-overview">
              View floor &amp; warehouse stock
            </Link>
          </Button>
        ) : null}
      </div>
    );
  }

  if (canAccessStockOverview) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to="/sales/stock-overview">
            Floor &amp; warehouse stock
          </Link>
        </Button>
      </div>
    );
  }

  return null;
}