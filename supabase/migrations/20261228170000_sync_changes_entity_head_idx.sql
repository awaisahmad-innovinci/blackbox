-- Speeds up "latest version of this record" lookups (sync push conflict check, publishFromRest,
-- entity-version-heads). Without it each lookup scans all of sync_changes (~0.75 s at 18k rows)
-- while holding the tenant sync lock, which queued every till's sync and the FBR reply.
create index concurrently if not exists sync_changes_tenant_entity_version_idx
  on public.sync_changes (tenant_id, entity_type, entity_id, entity_version desc);
