import { useEffect, useState } from "react";
import { formatMoney, validateTillInjectionAmount } from "@blackbox/shared";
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
import { useSupervisorTotp } from "@renderer/components/supervisor-totp-provider";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import { injectCashTill } from "@renderer/lib/local-db/till-source";
import { notify, useNotifyError } from "@blackbox/ui/notify";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tillId: string;
  tillName: string;
  currentCashBalance: number;
  managerId: string;
  managerName: string;
  onSuccess: () => void | Promise<void>;
};

export function InjectTillCashDialog({
  open,
  onOpenChange,
  tillId,
  tillName,
  currentCashBalance,
  managerId,
  managerName,
  onSuccess,
}: Props) {
  const { promptSupervisorTotp } = useSupervisorTotp();
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setAmount("");
      setError(null);
    }
  }, [open]);

  async function onConfirm(): Promise<void> {
    const value = Number(amount);
    const validationError = validateTillInjectionAmount(value);
    if (validationError) {
      setError(validationError);
      return;
    }

    const totp = await promptSupervisorTotp({ audience: "manager" });
    if (!totp.approved || !totp.supervisorUserId) return;

    setBusy(true);
    setError(null);
    try {
      await injectCashTill({
        id: tillId,
        managerId,
        managerName,
        fundedByUserId: totp.supervisorUserId,
        fundedByName: totp.supervisorDisplayName?.trim() || managerName,
        amount: value,
        supervisorDisplayName: totp.supervisorDisplayName,
      });
      onOpenChange(false);
      await onSuccess();
      notify.success("Cash added.");
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to inject cash"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add cash</DialogTitle>
        </DialogHeader>
        <p className="text-muted-foreground text-sm">
          Add cash from the approving manager&apos;s drawer into{" "}
          <span className="text-foreground font-medium">{tillName}</span>.
        </p>
        <p className="text-sm tabular-nums">
          Current till cash: Rs {formatMoney(currentCashBalance)}
        </p>
        <div className="space-y-2">
          <Label htmlFor="inject-amount">Amount (Rs)</Label>
          <Input
            id="inject-amount"
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            disabled={busy}
          />
        </div>
        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : null}
        <p className="text-muted-foreground text-xs">
          A manager authentication code is required. The amount cannot exceed the
          manager&apos;s drawer balance.
        </p>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="button" disabled={busy} onClick={() => void onConfirm()}>
            {busy ? "Saving…" : "Add cash"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}