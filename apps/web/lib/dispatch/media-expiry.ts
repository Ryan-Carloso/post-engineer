import { guardAlarm, withWakeupAlarms, type AlarmDeps, type AlarmSyncResult, type AlarmTime } from '@/lib/dispatch/alarm-sync';
import { mediaWakeupKey, type MediaWakeupKind } from '@/lib/dispatch/keys';
import { isUuid } from '@/lib/schedule-slot-id';

const ALARMED_UPLOAD_STATUSES = new Set(['pending', 'ready']);
const FAILURE_MESSAGE = '[dispatch] media expiry alarm not set; the media is removed once it is set again';

function expiryDate(value: AlarmTime): Date | null {
  if (value === null) return null;
  const at = value instanceof Date ? value : new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

async function setMediaAlarm(
  deps: AlarmDeps,
  kind: MediaWakeupKind,
  id: string,
  expiresAt: AlarmTime,
  after: Date | null,
): Promise<AlarmSyncResult> {
  if (!isUuid(id)) {
    deps.logger.warn('[dispatch] media expiry alarm skipped: id is not a UUID', { kind, id });
    return 'none';
  }
  const at = expiryDate(expiresAt);
  if (at === null || (after !== null && at.getTime() <= after.getTime())) return 'none';
  await deps.wakeup.set(mediaWakeupKey(kind, id), at, at.getTime());
  return 'scheduled';
}

async function readUploadAlarm(deps: AlarmDeps, uploadId: string, after: Date | null): Promise<AlarmSyncResult> {
  if (!isUuid(uploadId)) {
    deps.logger.warn('[dispatch] media expiry alarm skipped: id is not a UUID', { kind: 'video_upload', id: uploadId });
    return 'none';
  }
  const { data, error } = await deps.supabase
    .from('video_uploads')
    .select('status, expires_at')
    .eq('id', uploadId)
    .maybeSingle();
  if (error) throw new Error(`video_uploads expiry read failed: ${error.message}`);
  const row = data as { status?: unknown; expires_at?: unknown } | null;
  if (row === null || typeof row.expires_at !== 'string' || !ALARMED_UPLOAD_STATUSES.has(String(row.status))) {
    return 'none';
  }
  return setMediaAlarm(deps, 'video_upload', uploadId, row.expires_at, after);
}

interface SlotMediaRow {
  media_kind: string | null;
  media_ref: string | null;
  media_refs: string[] | null;
  media_expires_at: string | null;
  thumbnail_upload_id: string | null;
}

async function readSlotAlarms(deps: AlarmDeps, slotId: string, after: Date | null): Promise<AlarmSyncResult> {
  const { data, error } = await deps.supabase
    .from('scheduled_posts')
    .select('media_kind, media_ref, media_refs, media_expires_at, thumbnail_upload_id')
    .eq('id', slotId)
    .maybeSingle();
  if (error) throw new Error(`scheduled_posts media expiry read failed: ${error.message}`);
  const slot = data as SlotMediaRow | null;
  if (slot === null) return 'none';
  const results: AlarmSyncResult[] = [];
  if (slot.media_expires_at !== null) {
    results.push(await setMediaAlarm(deps, 'slot_image', slotId, slot.media_expires_at, after));
  }
  let uploadRefs: string[] = [];
  if (slot.media_kind === 'upload') {
    if (Array.isArray(slot.media_refs) && slot.media_refs.length > 0) uploadRefs = slot.media_refs;
    else if (slot.media_ref !== null) uploadRefs = [slot.media_ref];
  }
  for (const uploadId of [...uploadRefs, slot.thumbnail_upload_id]) {
    if (uploadId !== null) results.push(await readUploadAlarm(deps, uploadId, after));
  }
  return results.includes('scheduled') ? 'scheduled' : 'none';
}

export function syncMediaExpiryWith(
  deps: AlarmDeps,
  kind: MediaWakeupKind,
  id: string,
  expiresAt: AlarmTime,
): Promise<AlarmSyncResult> {
  return guardAlarm(deps, FAILURE_MESSAGE, { kind, id }, () => setMediaAlarm(deps, kind, id, expiresAt, null));
}

export function syncUploadExpiryWith(deps: AlarmDeps, uploadId: string, after: Date | null): Promise<AlarmSyncResult> {
  return guardAlarm(deps, FAILURE_MESSAGE, { upload_id: uploadId }, () => readUploadAlarm(deps, uploadId, after));
}

export function syncSlotMediaExpiryWith(deps: AlarmDeps, slotId: string, after: Date | null): Promise<AlarmSyncResult> {
  return guardAlarm(deps, FAILURE_MESSAGE, { slotId }, () => readSlotAlarms(deps, slotId, after));
}

export function syncMediaExpiry(
  kind: MediaWakeupKind,
  id: string,
  expiresAt: AlarmTime,
): Promise<AlarmSyncResult> {
  return withWakeupAlarms({ kind, id }, (deps) => syncMediaExpiryWith(deps, kind, id, expiresAt));
}

export function syncSlotMediaExpiry(slotId: string, after: Date | null = null): Promise<AlarmSyncResult> {
  return withWakeupAlarms({ slotId }, (deps) => syncSlotMediaExpiryWith(deps, slotId, after));
}

export function syncUploadExpiry(uploadId: string, after: Date | null = null): Promise<AlarmSyncResult> {
  return withWakeupAlarms({ upload_id: uploadId }, (deps) => syncUploadExpiryWith(deps, uploadId, after));
}
