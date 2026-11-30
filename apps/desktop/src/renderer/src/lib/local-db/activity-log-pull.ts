import { activityLogsApi } from "@renderer/lib/api/activity-logs";

export const ACTIVITY_LOGS_LAST_PULLED_AT_KEY = "activity_logs_last_pulled_at";

const PAGE_SIZE = 100;

export type PullActivityLogsOptions = {
  /** When true, clear the watermark and download the full tenant log (full / catalog pull). */
  full?: boolean;
};

/** Download tenant activity logs from the API into SQLite. */
export async function pullActivityLogsIntoLocal(
  options?: PullActivityLogsOptions,
): Promise<number> {
  const localDb = window.blackbox?.localDb;
  const upsert = localDb?.upsertActivityLogsFromPull;
  if (!upsert || !localDb?.getSyncMeta || !localDb?.setSyncMeta) {
    return 0;
  }

  if (options?.full) {
    await localDb.setSyncMeta(ACTIVITY_LOGS_LAST_PULLED_AT_KEY, "");
  }

  const lastPulled = await localDb.getSyncMeta(ACTIVITY_LOGS_LAST_PULLED_AT_KEY);
  const trimmed = lastPulled?.trim() ?? "";
  // API dateFrom expects YYYY-MM-DD (business-day start), not full ISO.
  const dateFrom =
    trimmed.length >= 10 ? trimmed.slice(0, 10) : undefined;

  let page = 1;
  let merged = 0;
  let maxCreatedAt = trimmed;
  const useInstantWatermark = trimmed.length > 10;

  while (true) {
    const result = await activityLogsApi.list({
      page,
      pageSize: PAGE_SIZE,
      dateFrom,
    });
    const fresh = useInstantWatermark
      ? result.items.filter((item) => item.createdAt > trimmed)
      : result.items;
    if (fresh.length > 0) {
      await upsert(fresh);
      merged += fresh.length;
      for (const item of fresh) {
        if (item.createdAt > maxCreatedAt) {
          maxCreatedAt = item.createdAt;
        }
      }
    }
    if (result.items.length === 0 || page * result.pageSize >= result.total) {
      break;
    }
    if (
      useInstantWatermark &&
      result.items.every((item) => item.createdAt <= trimmed)
    ) {
      break;
    }
    page += 1;
  }

  const watermark =
    maxCreatedAt.trim() || new Date().toISOString();
  await localDb.setSyncMeta(ACTIVITY_LOGS_LAST_PULLED_AT_KEY, watermark);

  return merged;
}