import { useEffect, useState } from "react";
import type { TillSessionDetail } from "@blackbox/shared";
import { formatMoney } from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@blackbox/ui/dialog";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";
import { Textarea } from "@blackbox/ui/textarea";
import { normalizeTillWithdrawalReason } from "@blackbox/shared";
import { useSupervisorTotp } from "@renderer/components/supervisor-totp-provider";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import { collectCashByAmountFromTill } from "@renderer/lib/local-db/till-source";
import { notify, useNotifyError } from "@blackbox/ui/notify";

type Step = "authorize" | "receive";

export function CollectCashDialog({
  open,
  onOpenChange,
  session,
  cashierUserId,
  cashierName,
  requireApproval,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: TillSessionDetail;
  cashierUserId: string;
  cashierName: string;
  requireApproval: boolean;
  onSuccess: (updated: TillSessionDetail) => void;
}) {
  const { promptSupervisorTotp } = useSupervisorTotp();
  const [step, setStep] = useState<Step>("authorize");
  const [supervisorUserId, setSupervisorUserId] = useState<string | undefined>();
  const [supervisorDisplayName, setSupervisorDisplayName] = useState<
    string | undefined
  >();
  const [receivedAmount, setReceivedAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setReceivedAmount("");
    setReason("");
    setSupervisorUserId(undefined);
    setSupervisorDisplayName(undefined);
    setStep(requireApproval ? "authorize" : "receive");
  }, [open, requireApproval]);

  async function onManagerAuthorize(): Promise<void> {
    setError(null);
    const totp = await promptSupervisorTotp({ audience: "manager" });
    if (!totp.approved) return;
    setSupervisorUserId(totp.supervisorUserId);
    setSupervisorDisplayName(totp.supervisorDisplayName);
    setStep("receive");
  }

  async function onConfirmReceive(): Promise<void> {
    const amount = Number(receivedAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter a valid cash received amount.");
      return;
    }
    if (amount > session.currentCashBalance) {
      setError("Amount exceeds current till cash balance.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const updated = await collectCashByAmountFromTill({
        cashierUserId,
        cashierName,
        amount,
        supervisorUserId,
        supervisorDisplayName,
        reason: normalizeTillWithdrawalReason(reason),
      });
      onSuccess(updated);
      onOpenChange(false);
      notify.success("Cash taken out.");
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to withdraw cash"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Withdraw cash</DialogTitle>
          <DialogDescription>
            {step === "authorize"
              ? "Ask a manager to enter their authentication code to authorize a cash withdrawal."
              : "Manager: enter the cash amount you received from this till."}
            {session.status === "CLOSED_LIMIT" ? (
              <>
                {" "}
                When enough cash is removed, the till reopens automatically for
                sales.
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {step === "authorize" ? (
          <div className="space-y-4">
            <p className="text-muted-foreground text-sm">
              Current till cash:{" "}
              <span className="font-medium tabular-nums text-foreground">
                Rs {formatMoney(session.currentCashBalance)}
              </span>
            </p>
            <Button
              type="button"
              className="w-full"
              disabled={busy}
              onClick={() => void onManagerAuthorize()}
            >
              Manager authentication code
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="cashReceivedAmount">Cash received (Rs)</Label>
              <Input
                id="cashReceivedAmount"
                type="number"
                min={0}
                max={session.currentCashBalance}
                step="any"
                inputMode="decimal"
                autoFocus
                value={receivedAmount}
                disabled={busy}
                onChange={(event) => setReceivedAmount(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void onConfirmReceive();
                  }
                }}
              />
              <p className="text-muted-foreground text-xs">
                Max {formatMoney(session.currentCashBalance)} in till
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="cashWithdrawalReason">Reason (optional)</Label>
              <Textarea
                id="cashWithdrawalReason"
                value={reason}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Why is this cash being withdrawn?"
                rows={3}
              />
            </div>
          </div>
        )}

        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : null}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          {step === "receive" ? (
            <Button
              type="button"
              disabled={busy || receivedAmount.trim() === ""}
              onClick={() => void onConfirmReceive()}
            >
              {busy ? "Saving…" : "Confirm withdrawal"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
