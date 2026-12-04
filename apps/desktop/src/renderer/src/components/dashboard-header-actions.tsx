import { Link } from "react-router-dom";
import { Button } from "@blackbox/ui/button";
import { useSalesAccess } from "@renderer/lib/use-sales-access";

export function DashboardHeaderActions() {
  const {
    cashierOnly,
    showManagerDashboard,
    canAccessStockOverview,
  } = useSalesAccess();

  if (cashierOnly) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" asChild>
          <Link to="/sales/till">Open till</Link>
        </Button>
      </div>
    );
  }

  if (showManagerDashboard) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" asChild>
          <Link to="/cash-flow">
            Cash flow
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