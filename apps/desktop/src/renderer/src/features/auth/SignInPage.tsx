import { useState, type FormEvent } from "react";
import { SESSION_ALREADY_ACTIVE_ON_OTHER_DEVICE_MESSAGE } from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@blackbox/ui/card";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";
import { ApiError, getApiErrorMessage } from "@renderer/lib/api/client";
import { BrandLogo } from "@renderer/components/brand-logo";
import { useAppVersion } from "@renderer/lib/app-version";
import { useSession } from "@renderer/lib/session/context";
import { useNotifyError } from "@blackbox/ui/notify";

const REINSTALL_HINT =
  " If you reinstalled the app, ask your admin to revoke the old device in web admin → Devices, then try again.";

export function SignInPage() {
  const { signIn } = useSession();
  const appVersion = useAppVersion();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await signIn(identifier.trim(), password);
    } catch (err: unknown) {
      let message = getApiErrorMessage(err, "Sign in failed");
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        err.message === SESSION_ALREADY_ACTIVE_ON_OTHER_DEVICE_MESSAGE
      ) {
        message += REINSTALL_HINT;
      }
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bg-background text-foreground flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-sm">
      <Card className="w-full">
        <CardHeader>
          <BrandLogo />
          <CardTitle className="text-xl">Sign in</CardTitle>
          <p className="text-muted-foreground text-sm">
            Use the credentials your owner created for you. This machine is
            registered as a device on first sign in.
          </p>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={(e) => void onSubmit(e)}>
            <div className="space-y-1.5">
              <Label htmlFor="identifier">Email or username</Label>
              <Input
                id="identifier"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                autoComplete="username"
                autoFocus
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
            {error ? (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            ) : null}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </CardContent>
      </Card>
      {appVersion ? (
        <p className="text-muted-foreground mt-4 text-center text-xs tabular-nums">
          v{appVersion}
        </p>
      ) : null}
      </div>
    </div>
  );
}
