"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Badge } from "@blackbox/ui/badge";
import { Button } from "@blackbox/ui/button";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";
import { RequirePermission } from "@/components/require-permission";
import { useAuth } from "@/components/auth-provider";
import { TotpAuthySection } from "@/components/totp-authy-section";
import { userHasSupervisorRole } from "@/lib/totp-api";
import { PageHeader } from "@/components/page-header";
import { PasswordInput } from "@/components/password-input";
import { RoleChecklist } from "@/components/role-checklist";
import { LoadingState, PageError } from "@/components/page-state";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ActiveBadge } from "@/components/status-badges";
import {
  FieldStatus,
  FormError,
  FormSuccess,
  SectionCard,
} from "@/components/section-card";
import {
  activateUser,
  deactivateUser,
  deleteUser,
  getUser,
  listRoles,
  replaceUserRoles,
  restoreUser,
  updateUser,
  type RoleDto,
  type UserDto,
} from "@/lib/admin-api";
import { toCreateUserFacingError, toUserFacingError } from "@/lib/api-error";
import {
  emailError,
  liveEmailError,
  livePasswordError,
  livePersonNameError,
  liveUsernameError,
  personNameError,
  usernameError,
} from "@blackbox/shared";
import { useNotifyError, useNotifySuccess } from "@blackbox/ui/notify";

function firstSystemRole(roleList: RoleDto[], roleIds: string[]): string[] {
  const systemIds = new Set(
    roleList.filter((role) => role.isSystem).map((role) => role.id),
  );
  const match = roleIds.find((id) => systemIds.has(id));
  return match ? [match] : [];
}

export default function UserDetailPage() {
  const params = useParams<{ id: string }>();
  const { hasPermission, user: authUser } = useAuth();
  const [user, setUser] = useState<UserDto | null>(null);
  const [roles, setRoles] = useState<RoleDto[]>([]);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState<string | null>(null);
  useNotifySuccess(success);
  const [formError, setFormError] = useState<string | null>(null);
  useNotifyError(formError);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [activateConfirmOpen, setActivateConfirmOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [profile, setProfile] = useState({
    fullName: "",
    email: "",
    username: "",
    password: "",
  });
  const [profileAttempted, setProfileAttempted] = useState(false);

  const nameErr = profileAttempted
    ? personNameError(profile.fullName)
    : livePersonNameError(profile.fullName);
  const mailErr = profileAttempted
    ? emailError(profile.email)
    : liveEmailError(profile.email);
  const userErr = profileAttempted
    ? usernameError(profile.username)
    : liveUsernameError(profile.username);
  const passwordErr = livePasswordError(profile.password);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [u, r] = await Promise.all([
        getUser(params.id),
        listRoles().catch(() => [] as RoleDto[]),
      ]);
      setUser(u);
      setRoles(r);
      setSelectedRoles(firstSystemRole(r, u.roleIds));
      setProfile({
        fullName: u.fullName,
        email: u.email,
        username: u.username,
        password: "",
      });
      setProfileAttempted(false);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onSaveProfile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!user) return;
    setProfileAttempted(true);
    const fullName = profile.fullName;
    const email = profile.email;
    const username = profile.username;
    const password = profile.password;

    if (
      personNameError(fullName) ||
      emailError(email) ||
      usernameError(username) ||
      (password && password.length < 8)
    ) {
      return;
    }

    setBusy(true);
    setSuccess(null);
    setFormError(null);
    try {
      const updated = await updateUser(user.id, {
        fullName: fullName.trim(),
        email: email.trim(),
        username: username.trim(),
        ...(password ? { password } : {}),
      });
      setUser(updated);
      setProfile({
        fullName: updated.fullName,
        email: updated.email,
        username: updated.username,
        password: "",
      });
      setSuccess("Profile saved.");
    } catch (err) {
      setFormError(toCreateUserFacingError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onSaveRoles() {
    if (!user) return;
    if (
      selectedRoles.length !== 1 ||
      !roles.some(
        (role) =>
          role.isSystem &&
          (role.key !== "OWNER" || isOwner) &&
          role.id === selectedRoles[0],
      )
    ) {
      setFormError("Choose one role.");
      return;
    }
    setBusy(true);
    setSuccess(null);
    setFormError(null);
    try {
      const updated = await replaceUserRoles(user.id, selectedRoles);
      setUser(updated);
      setSelectedRoles(firstSystemRole(roles, updated.roleIds));
      setSuccess("Roles updated.");
    } catch (err) {
      setFormError(toUserFacingError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onDeactivate() {
    if (!user) return;
    setBusy(true);
    setSuccess(null);
    setFormError(null);
    try {
      const updated = await deactivateUser(user.id);
      setUser(updated);
      setConfirmOpen(false);
      setSuccess("User deactivated.");
    } catch (err) {
      setFormError(toUserFacingError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onActivate() {
    if (!user) return;
    setBusy(true);
    setSuccess(null);
    setFormError(null);
    try {
      const updated = await activateUser(user.id);
      setUser(updated);
      setActivateConfirmOpen(false);
      setSuccess("User activated.");
    } catch (err) {
      setFormError(toUserFacingError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onDelete() {
    if (!user) return;
    setBusy(true);
    setSuccess(null);
    setFormError(null);
    try {
      const updated = await deleteUser(user.id);
      setUser(updated);
      setDeleteConfirmOpen(false);
      setSuccess("User deleted. Find them under the Deleted filter to restore.");
    } catch (err) {
      setDeleteConfirmOpen(false);
      setFormError(toUserFacingError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onRestore() {
    if (!user) return;
    setBusy(true);
    setSuccess(null);
    setFormError(null);
    try {
      const updated = await restoreUser(user.id);
      setUser(updated);
      setSuccess("User restored as inactive. Activate them to allow sign-in.");
    } catch (err) {
      setFormError(toUserFacingError(err));
    } finally {
      setBusy(false);
    }
  }

  const isOwner = Boolean(
    user?.roleIds.some(
      (roleId) => roles.find((role) => role.id === roleId)?.key === "OWNER",
    ),
  );
  const canDelete =
    hasPermission("users.deactivate") &&
    Boolean(user) &&
    !user?.deletedAt &&
    authUser?.id !== user?.id &&
    !isOwner;

  return (
    <RequirePermission permissions={["users.read"]}>
      <div className="bb-page-narrow">
        <PageHeader
          breadcrumb={
            <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
              <Link href="/app/users">
                <ArrowLeft className="size-3.5" />
                Users
              </Link>
            </Button>
          }
          title={user?.fullName ?? "User"}
          description={user ? `@${user.username} · ${user.email}` : undefined}
          actions={
            user ? (
              user.deletedAt ? (
                <Badge variant="outline">Deleted</Badge>
              ) : (
                <ActiveBadge active={user.isActive} />
              )
            ) : null
          }
        />

        {loading ? <LoadingState /> : null}
        {error ? <PageError error={error} onRetry={() => void load()} /> : null}

        {user && !loading ? (
          <>
            <FormSuccess>{success}</FormSuccess>
            <FormError>{formError}</FormError>

            <SectionCard
              title="Profile"
              description="Account identity for this workspace."
            >
              {hasPermission("users.write") ? (
                <form className="space-y-4" onSubmit={(e) => void onSaveProfile(e)}>
                  <div className="space-y-2">
                    <Label htmlFor="fullName">Full name</Label>
                    <Input
                      id="fullName"
                      name="fullName"
                      value={profile.fullName}
                      required
                      aria-invalid={Boolean(nameErr)}
                      onChange={(e) =>
                        setProfile((p) => ({ ...p, fullName: e.target.value }))
                      }
                    />
                    <FieldStatus
                      error={nameErr}
                      hint="Letters only, with spaces between words."
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="email">Email</Label>
                    <Input
                      id="email"
                      name="email"
                      type="email"
                      value={profile.email}
                      required
                      aria-invalid={Boolean(mailErr)}
                      onChange={(e) =>
                        setProfile((p) => ({ ...p, email: e.target.value }))
                      }
                    />
                    <FieldStatus error={mailErr} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="username">Username</Label>
                    <Input
                      id="username"
                      name="username"
                      value={profile.username}
                      required
                      minLength={3}
                      aria-invalid={Boolean(userErr)}
                      onChange={(e) =>
                        setProfile((p) => ({ ...p, username: e.target.value }))
                      }
                    />
                    <FieldStatus
                      error={userErr}
                      hint="Letters, numbers, and special characters. No spaces."
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="password">New password</Label>
                    <PasswordInput
                      id="password"
                      name="password"
                      minLength={8}
                      placeholder="Leave blank to keep current"
                      value={profile.password}
                      aria-invalid={Boolean(passwordErr)}
                      onChange={(e) =>
                        setProfile((p) => ({ ...p, password: e.target.value }))
                      }
                    />
                    <FieldStatus
                      error={passwordErr}
                      hint="Optional. Minimum 8 characters if set."
                    />
                  </div>
                  <Button type="submit" disabled={busy}>
                    {busy ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        Saving…
                      </>
                    ) : (
                      "Save changes"
                    )}
                  </Button>
                </form>
              ) : (
                <div className="space-y-2 text-sm">
                  <p>
                    <span className="text-muted-foreground">Email:</span>{" "}
                    {user.email}
                  </p>
                  <p>
                    <span className="text-muted-foreground">Username:</span>{" "}
                    {user.username}
                  </p>
                </div>
              )}
            </SectionCard>

            {hasPermission("users.write") ? (
              <SectionCard
                title="Roles"
                description="Roles grant permission keys. Authorization uses permissions, not role names."
                footer={
                  <Button
                    disabled={
                      busy ||
                      !roles.some(
                        (role) =>
                          role.isSystem &&
                          (role.key !== "OWNER" || isOwner) &&
                          role.id === selectedRoles[0],
                      )
                    }
                    onClick={() => void onSaveRoles()}
                  >
                    {busy ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        Saving roles…
                      </>
                    ) : (
                      "Save roles"
                    )}
                  </Button>
                }
              >
                <RoleChecklist
                  roles={roles.filter(
                    (role) =>
                      role.isSystem && (role.key !== "OWNER" || isOwner),
                  )}
                  selectedIds={selectedRoles}
                  onChange={setSelectedRoles}
                  selection="single"
                  disabled={busy}
                />
                <p className="text-muted-foreground text-xs">Choose one role.</p>
              </SectionCard>
            ) : user.roleIds.length > 0 ? (
              <SectionCard title="Roles" description="Assigned roles (read-only).">
                <RoleChecklist
                  roles={roles.filter(
                    (role) => role.isSystem && user.roleIds.includes(role.id),
                  )}
                  selectedIds={user.roleIds}
                  onChange={() => undefined}
                  disabled
                />
              </SectionCard>
            ) : null}

            {user && userHasSupervisorRole(user.roleIds, roles) ? (
              <TotpAuthySection
                userId={user.id}
                isSelf={authUser?.id === user.id}
                canManage={hasPermission("users.write")}
              />
            ) : null}

            {hasPermission("users.deactivate") && user.deletedAt ? (
              <SectionCard
                title="Restore user"
                description="Bring this user back to the list. They stay inactive until you activate them."
              >
                <Button disabled={busy} onClick={() => void onRestore()}>
                  Restore user
                </Button>
              </SectionCard>
            ) : null}

            {hasPermission("users.deactivate") && !user.isActive && !user.deletedAt ? (
              <SectionCard
                title="Activate user"
                description="Restore sign-in access for this workspace member."
              >
                <Button disabled={busy} onClick={() => setActivateConfirmOpen(true)}>
                  Activate user
                </Button>
              </SectionCard>
            ) : null}

            {/* Previous condition (self could deactivate): hasPermission("users.deactivate") && user.isActive */}
            {hasPermission("users.deactivate") &&
            user.isActive &&
            authUser?.id !== user.id ? (
              <SectionCard
                title="Danger zone"
                description="Deactivating prevents this user from signing in. An owner can activate them again from this page."
              >
                <Button
                  variant="destructive"
                  disabled={busy}
                  onClick={() => setConfirmOpen(true)}
                >
                  Deactivate user
                </Button>
              </SectionCard>
            ) : null}

            {canDelete ? (
              <SectionCard
                title="Delete user"
                description="Deleting signs this user out, blocks sign-in, and hides them from the users list. Past sales and records keep their name."
              >
                <Button
                  variant="destructive"
                  disabled={busy}
                  onClick={() => setDeleteConfirmOpen(true)}
                >
                  Delete user
                </Button>
              </SectionCard>
            ) : null}
          </>
        ) : null}
      </div>

      <ConfirmDialog
        open={activateConfirmOpen}
        onOpenChange={setActivateConfirmOpen}
        title="Activate user?"
        description="This user will be able to sign in to this workspace again."
        confirmLabel="Activate user"
        loading={busy}
        onConfirm={onActivate}
      />

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Deactivate user?"
        description="This user will no longer be able to sign in. An owner can activate them again from this page."
        confirmLabel="Deactivate user"
        destructive
        loading={busy}
        onConfirm={onDeactivate}
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title="Delete user?"
        description="This user will be signed out and hidden from the users list. You can restore them from the Deleted filter."
        confirmLabel="Delete user"
        destructive
        loading={busy}
        onConfirm={onDelete}
      />
    </RequirePermission>
  );
}
