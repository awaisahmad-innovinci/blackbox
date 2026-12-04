import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { EntityStatus, SyncEntityType } from "@blackbox/shared";
import {
  normalizeOptionalStoredText,
  normalizeStoredText,
} from "@blackbox/shared";
import { Button } from "@blackbox/ui/button";
import { Input } from "@blackbox/ui/input";
import { Label } from "@blackbox/ui/label";
import { Textarea } from "@blackbox/ui/textarea";
import { getApiErrorMessage } from "@renderer/lib/api/client";
import { syncNow } from "@renderer/lib/sync/sync-status";
import { commitLocalChange, isDeviceBound } from "@renderer/lib/local-db/local-write";
import { resolveCanonicalEntityId } from "@renderer/lib/local-db/resolve-canonical-entity-id";
import {
  KEYBOARD_HINT_ENTER,
  KEYBOARD_HINT_SAVE,
  KeyboardHints,
} from "@renderer/components/keyboard-hints";
import {
  FormEnterNav,
  formSelectPickerProps,
} from "@renderer/components/form-enter-nav";
import { usePageKeyboard } from "@renderer/lib/use-page-keyboard";
import { useConfirm } from "@renderer/components/confirm-provider";
import type { Brand, Category, VendorGroup } from "@blackbox/shared";
import type { TaxonomyRow } from "./TaxonomyListPage";
import { notify, useNotifyError } from "@blackbox/ui/notify";

async function upsertTaxonomyCache(
  kind: "brand" | "category" | "vendor_group",
  row: TaxonomyRow,
): Promise<void> {
  try {
    if (kind === "brand") {
      await window.blackbox?.localDb?.upsertBrands?.([row as Brand]);
    } else if (kind === "category") {
      await window.blackbox?.localDb?.upsertCategories?.([row as Category]);
    } else {
      await window.blackbox?.localDb?.upsertVendorGroups?.([row as VendorGroup]);
    }
  } catch {
    /* optional cache */
  }
}

export function TaxonomyFormPage({
  titleNew,
  titleEdit,
  basePath,
  entityLabel,
  loadOne,
  create,
  update,
  deactivate,
  remove,
  restore,
  syncEntityType,
}: {
  titleNew: string;
  titleEdit: string;
  basePath: string;
  entityLabel: string;
  loadOne: (id: string) => Promise<TaxonomyRow>;
  create: (body: {
    name: string;
    description?: string;
    status?: EntityStatus;
  }) => Promise<TaxonomyRow>;
  update: (
    id: string,
    body: { name: string; description?: string; status?: EntityStatus },
  ) => Promise<TaxonomyRow>;
  deactivate: (id: string) => Promise<TaxonomyRow>;
  remove: (id: string) => Promise<TaxonomyRow>;
  restore: (id: string) => Promise<TaxonomyRow>;
  syncEntityType?: Extract<
    SyncEntityType,
    "brand" | "category" | "vendor_group"
  >;
}) {
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const confirm = useConfirm();
  const label = entityLabel.charAt(0).toUpperCase() + entityLabel.slice(1);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<EntityStatus>("active");
  const [deletedAt, setDeletedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useNotifyError(error);

  usePageKeyboard({
    onSave: () => void onSave(),
    enabled: !loading,
  });

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    void loadOne(id)
      .then((row) => {
        if (cancelled) return;
        setName(row.name);
        setDescription(row.description ?? "");
        setStatus(row.status);
        setDeletedAt(row.deletedAt ?? null);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(getApiErrorMessage(err, `Failed to load ${entityLabel}`));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, loadOne, entityLabel]);

  async function onSave() {
    setError(null);
    if (!name.trim()) {
      setError("Name is required");
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: normalizeStoredText(name),
        description: normalizeOptionalStoredText(description),
        status,
      };
      if (syncEntityType && (await isDeviceBound())) {
        let rowId = isEdit && id ? id : null;
        if (!rowId) {
          const existingId = await resolveCanonicalEntityId({
            entityType: syncEntityType,
            name: body.name,
          });
          rowId = existingId ?? crypto.randomUUID();
        }
        await commitLocalChange({
          entityType: syncEntityType,
          entityId: rowId,
          operation: status === "inactive" ? "DELETE" : "UPSERT",
          payload: { id: rowId, ...body },
        });
        void syncNow();
        notify.success(`${label} saved.`);
        navigate(basePath);
        return;
      }
      const saved =
        isEdit && id ? await update(id, body) : await create(body);
      if (syncEntityType) {
        await upsertTaxonomyCache(syncEntityType, saved);
      }
      notify.success(`${label} saved.`);
      navigate(basePath);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, `Failed to save ${entityLabel}`));
    } finally {
      setSaving(false);
    }
  }

  async function onDeactivate() {
    if (!id) return;
    setError(null);
    setSaving(true);
    try {
      if (syncEntityType && (await isDeviceBound())) {
        await commitLocalChange({
          entityType: syncEntityType,
          entityId: id,
          operation: "DELETE",
          payload: { id, name: normalizeStoredText(name), description: normalizeOptionalStoredText(description), status: "inactive" },
        });
        void syncNow();
        notify.success(`${label} deactivated.`);
        navigate(basePath);
        return;
      }
      const saved = await deactivate(id);
      if (syncEntityType) {
        await upsertTaxonomyCache(syncEntityType, saved);
      }
      notify.success(`${label} deactivated.`);
      navigate(basePath);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, `Failed to deactivate ${entityLabel}`));
    } finally {
      setSaving(false);
    }
  }

  async function onActivate() {
    if (!id) return;
    setError(null);
    setSaving(true);
    try {
      const body = {
        name: normalizeStoredText(name),
        description: normalizeOptionalStoredText(description),
        status: "active" as const,
      };
      if (syncEntityType && (await isDeviceBound())) {
        await commitLocalChange({
          entityType: syncEntityType,
          entityId: id,
          operation: "UPSERT",
          payload: { id, ...body },
        });
        void syncNow();
        notify.success(`${label} activated.`);
        navigate(basePath);
        return;
      }
      const saved = await update(id, body);
      if (syncEntityType) {
        await upsertTaxonomyCache(syncEntityType, saved);
      }
      notify.success(`${label} activated.`);
      navigate(basePath);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, `Failed to activate ${entityLabel}`));
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    if (!id) return;
    const ok = await confirm({
      title: `Delete ${entityLabel}?`,
      description: `${name} will be hidden from lists and pickers. Past records keep it, and you can restore it from the Deleted filter.`,
      confirmLabel: "Delete",
    });
    if (!ok) return;
    setError(null);
    setSaving(true);
    try {
      if (syncEntityType && (await isDeviceBound())) {
        await commitLocalChange({
          entityType: syncEntityType,
          entityId: id,
          operation: "DELETE",
          payload: {
            id,
            name: normalizeStoredText(name),
            description: normalizeOptionalStoredText(description),
            status: "inactive",
            deletedAt: new Date().toISOString(),
          },
        });
        void syncNow();
        notify.success(`${label} deleted.`);
        navigate(basePath);
        return;
      }
      const saved = await remove(id);
      if (syncEntityType) {
        await upsertTaxonomyCache(syncEntityType, saved);
      }
      notify.success(`${label} deleted.`);
      navigate(basePath);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, `Failed to delete ${entityLabel}`));
    } finally {
      setSaving(false);
    }
  }

  async function onRestore() {
    if (!id) return;
    setError(null);
    setSaving(true);
    try {
      if (syncEntityType && (await isDeviceBound())) {
        await commitLocalChange({
          entityType: syncEntityType,
          entityId: id,
          operation: "UPSERT",
          payload: {
            id,
            name: normalizeStoredText(name),
            description: normalizeOptionalStoredText(description),
            status: "inactive",
            deletedAt: null,
          },
        });
        void syncNow();
        setStatus("inactive");
        setDeletedAt(null);
        return;
      }
      const saved = await restore(id);
      if (syncEntityType) {
        await upsertTaxonomyCache(syncEntityType, saved);
      }
      setStatus(saved.status);
      setDeletedAt(saved.deletedAt ?? null);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, `Failed to restore ${entityLabel}`));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {isEdit ? titleEdit : titleNew}
          </h1>
          {isEdit ? (
            <p className="text-muted-foreground mt-1 text-sm capitalize">
              Status: {deletedAt ? "deleted" : status}
            </p>
          ) : null}
        </div>
        <Button variant="ghost" onClick={() => navigate(basePath)}>
          Back
        </Button>
      </div>

      {error ? (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 text-destructive rounded-lg border px-4 py-3 text-sm"
        >
          {error}
        </div>
      ) : null}

      <FormEnterNav className="bb-panel grid max-w-xl gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="name">Name *</Label>
          <Input
            id="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={(e) => setName(normalizeStoredText(e.target.value))}
            autoFocus
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="description">Description</Label>
          <Textarea
            id="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={(e) =>
              setDescription(normalizeOptionalStoredText(e.target.value))
            }
            rows={3}
          />
        </div>
        {isEdit ? (
          <div className="space-y-1.5">
            <Label htmlFor="status">Status</Label>
            <select
              id="status"
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
              {...formSelectPickerProps()}
              value={status}
              onChange={(e) => setStatus(e.target.value as EntityStatus)}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        ) : null}
      </FormEnterNav>

      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={saving} onClick={() => void onSave()}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => navigate(basePath)}
        >
          Cancel
        </Button>
        {isEdit && !deletedAt && status === "active" ? (
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={() => void onDeactivate()}
          >
            Deactivate
          </Button>
        ) : null}
        {isEdit && !deletedAt && status === "inactive" ? (
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={() => void onActivate()}
          >
            Activate
          </Button>
        ) : null}
        {isEdit && !deletedAt ? (
          <Button
            type="button"
            variant="destructive"
            disabled={saving}
            onClick={() => void onDelete()}
          >
            Delete
          </Button>
        ) : null}
        {isEdit && deletedAt ? (
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => void onRestore()}
          >
            Restore
          </Button>
        ) : null}
      </div>

      <KeyboardHints hints={[KEYBOARD_HINT_ENTER, KEYBOARD_HINT_SAVE]} />
    </div>
  );
}
