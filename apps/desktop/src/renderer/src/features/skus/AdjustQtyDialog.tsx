import { useEffect, useState } from "react";
import type {
  InventoryAdjustmentLocation,
  InventoryAdjustmentReason,
  WarehouseListItem,
  WarehouseStockRow,
} from "@blackbox/shared";
import {
  INVENTORY_ADJUSTMENT_LOCATION_LABELS,
  INVENTORY_ADJUSTMENT_LOCATIONS,
  INVENTORY_ADJUSTMENT_REASON_LABELS,
  INVENTORY_ADJUSTMENT_REASONS,
} from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@blackbox/ui/dialog";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";
import {
  FormEnterNav,
  formSelectPickerProps,
} from "@renderer/components/form-enter-nav";
import {
  KEYBOARD_HINT_ENTER,
  KEYBOARD_HINT_SAVE,
  KeyboardHints,
} from "@renderer/components/keyboard-hints";
import { useSupervisorTotp } from "@renderer/components/supervisor-totp-provider";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import { logActivityEvent } from "@renderer/lib/api/activity-logs";
import { skusApi } from "@renderer/lib/api/skus";
import { loadWarehouses } from "@renderer/lib/local-db/entity-source";
import {
  commitLocalChange,
  isDeviceBound,
} from "@renderer/lib/local-db/local-write";
import { handleDialogOpenChange } from "@renderer/lib/on-dialog-open-change";
import { useSession } from "@renderer/lib/session/context";
import { syncNow } from "@renderer/lib/sync/sync-status";
import { usePageKeyboard } from "@renderer/lib/use-page-keyboard";
import { useNotifyError } from "@blackbox/ui/notify";

export function AdjustQtyDialog({
  open,
  skuId,
  sku,
  variantName,
  baseUnitName,
  inventory,
  onClose,
  onAdjusted,
}: {
  open: boolean;
  skuId: string;
  sku: string;
  variantName: string;
  baseUnitName: string | null;
  inventory: WarehouseStockRow[];
  onClose: () => void;
  onAdjusted: () => void;
}) {
  const { user } = useSession();
  const { promptSupervisorTotp } = useSupervisorTotp();
  const [warehouses, setWarehouses] = useState<WarehouseListItem[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [location, setLocation] = useState<InventoryAdjustmentLocation | "">(
    "",
  );
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState<InventoryAdjustmentReason | "">("");
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setWarehouseId("");
    setLocation("");
    setQuantity("");
    setReason("");
    setError(null);
    setSaving(false);
    void loadWarehouses("active")
      .then((rows) => {
        if (cancelled) return;
        setWarehouses(rows);
        if (rows.length === 1) setWarehouseId(rows[0]!.id);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(getApiErrorMessage(err, "Failed to load warehouses"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const quantityN = Number(quantity);
  const stockRow = inventory.find((row) => row.warehouseId === warehouseId);
  const available =
    location === "FLOOR"
      ? Number(stockRow?.floorQuantity ?? 0)
      : location === "WAREHOUSE"
        ? Number(stockRow?.quantityAvailable ?? 0)
        : null;
  const quantityError =
    !quantity.trim() || !Number.isFinite(quantityN) || quantityN <= 0
      ? "Quantity must be greater than zero"
      : available != null && quantityN > available
        ? `Quantity exceeds ${location === "FLOOR" ? "floor" : "warehouse"} stock: requested ${quantityN}, available ${available}`
        : null;
  const warehouseError = warehouseId ? null : "Choose a warehouse";
  const locationError = location ? null : "Choose warehouse or floor";
  const reasonError = reason ? null : "Choose Lost or Stolen";
  const canSave =
    Boolean(warehouseId) &&
    Boolean(location) &&
    Boolean(reason) &&
    !quantityError &&
    !saving &&
    warehouses.length > 0;
  const unitLabel = baseUnitName?.trim() || "base unit";

  function handleOpenChange(next: boolean) {
    handleDialogOpenChange(
      next,
      () => {
        if (!saving) onClose();
      },
      !saving,
    );
  }

  async function onSave() {
    if (!canSave || !warehouseId || !location || !reason) return;
    setSaving(true);
    setError(null);
    const warehouse = warehouses.find((row) => row.id === warehouseId);
    try {
      const totp = await promptSupervisorTotp({ audience: "owner" });
      if (!totp.approved) {
        setSaving(false);
        return;
      }
      if (await isDeviceBound()) {
        const adjustmentId = crypto.randomUUID();
        const now = new Date().toISOString();
        await commitLocalChange({
          entityType: "inventory_adjustment",
          entityId: adjustmentId,
          operation: "UPSERT",
          payload: {
            id: adjustmentId,
            warehouseId,
            warehouseName: warehouse?.name ?? "",
            productSkuId: skuId,
            sku,
            variantName,
            location,
            quantity: quantityN,
            reason,
            createdByUserId: user?.id ?? null,
            approvedByUserId: totp.supervisorUserId,
            createdAt: now,
          },
        });
        if (user?.id) {
          const actorName = user.fullName?.trim() || user.username;
          await logActivityEvent(
            {
              eventType: "inventory.stock_adjusted",
              actorUserId: user.id,
              supervisorUserId: totp.supervisorUserId,
              summary: `${actorName} wrote off ${quantityN} of ${sku} from ${INVENTORY_ADJUSTMENT_LOCATION_LABELS[location].toLowerCase()} as ${INVENTORY_ADJUSTMENT_REASON_LABELS[reason]}`,
              metadata: {
                adjustmentId,
                productSkuId: skuId,
                warehouseId,
                location,
                quantity: quantityN,
                reason,
              },
            },
            {
              actorName,
              supervisorName: totp.supervisorDisplayName,
            },
          );
        }
        await syncNow();
      } else {
        await skusApi.adjustStock(skuId, {
          warehouseId,
          location,
          quantity: quantityN,
          reason,
          ownerCode: totp.code,
        });
      }
      onAdjusted();
      onClose();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to adjust quantity"));
    } finally {
      setSaving(false);
    }
  }

  usePageKeyboard({
    enabled: open,
    onSave: () => {
      if (canSave) void onSave();
    },
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="fixed top-1/2 left-1/2 max-h-[85vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Adjust qty</DialogTitle>
        </DialogHeader>
        <p className="text-muted-foreground text-sm">
          Write off lost or stolen quantity from warehouse or floor stock. The
          SKU stays on file. An owner authentication code is required.
        </p>
        {error ? (
          <div
            role="alert"
            className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm"
          >
            {error}
          </div>
        ) : null}
        <FormEnterNav className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="adjust-warehouse">Warehouse</Label>
            <select
              id="adjust-warehouse"
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              {...formSelectPickerProps()}
              value={warehouseId}
              aria-invalid={Boolean(warehouseError) && warehouses.length > 0}
              onChange={(e) => setWarehouseId(e.target.value)}
            >
              <option value="">—</option>
              {warehouses.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
            {warehouses.length === 0 ? (
              <p className="text-destructive text-xs">No active warehouse.</p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="adjust-location">Location</Label>
            <select
              id="adjust-location"
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              {...formSelectPickerProps()}
              value={location}
              aria-invalid={Boolean(locationError)}
              onChange={(e) =>
                setLocation(e.target.value as InventoryAdjustmentLocation | "")
              }
            >
              <option value="">—</option>
              {INVENTORY_ADJUSTMENT_LOCATIONS.map((value) => (
                <option key={value} value={value}>
                  {INVENTORY_ADJUSTMENT_LOCATION_LABELS[value]}
                </option>
              ))}
            </select>
            {locationError && location === "" && quantity.trim() ? (
              <p className="text-destructive text-xs">{locationError}</p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="adjust-qty">Quantity ({unitLabel})</Label>
            <Input
              id="adjust-qty"
              inputMode="decimal"
              value={quantity}
              aria-invalid={Boolean(quantity.trim()) && Boolean(quantityError)}
              onChange={(e) => setQuantity(e.target.value)}
            />
            {quantity.trim() && quantityError ? (
              <p className="text-destructive text-xs">{quantityError}</p>
            ) : available != null ? (
              <p className="text-muted-foreground text-xs">
                Available {available} {unitLabel} at this location.
              </p>
            ) : (
              <p className="text-muted-foreground text-xs">
                Removed only from the chosen location.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="adjust-reason">Reason</Label>
            <select
              id="adjust-reason"
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              {...formSelectPickerProps()}
              value={reason}
              aria-invalid={Boolean(reasonError) && quantity.trim() !== ""}
              onChange={(e) =>
                setReason(e.target.value as InventoryAdjustmentReason | "")
              }
            >
              <option value="">—</option>
              {INVENTORY_ADJUSTMENT_REASONS.map((value) => (
                <option key={value} value={value}>
                  {INVENTORY_ADJUSTMENT_REASON_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
        </FormEnterNav>
        <KeyboardHints hints={[KEYBOARD_HINT_ENTER, KEYBOARD_HINT_SAVE]} />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => handleOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!canSave}
            onClick={() => void onSave()}
          >
            {saving ? "Adjusting…" : "Adjust qty"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
