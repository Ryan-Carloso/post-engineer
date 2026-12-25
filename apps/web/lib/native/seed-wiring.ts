import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { SCHEDULE_ACCOUNT_COLUMNS, SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import {
  seedNativeSlotWith,
  type NativeSeedDeps,
  type NativeSeedStore,
  type SeedAccount,
  type SeedSlotResult,
  type SeedableTarget,
} from '@/lib/native/seed';
import { logger } from '@/lib/logger';
import { isScheduleMode } from '@/lib/contracts/schedule';
import { isUuid } from '@/lib/schedule-slot-id';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const SLOT_COLUMNS = 'id, schedule_id, status, slot_at, media_kind, media_ref, publish_outcomes, youtube_privacy, schedule_mode';
const UPLOAD_COLUMNS = 'id, status';
const SCHEDULE_COLUMNS = ['id', 'providers', ...Object.values(SCHEDULE_ACCOUNT_COLUMNS)].join(', ');
const STORED_UPLOAD_STATUS = 'ready';

type Row = Record<string, unknown>;

interface TargetReads {
  upload(id: string): Promise<Row | null>;
  schedule(id: string): Promise<Row | null>;
}

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function outcomeRows(raw: unknown): unknown[] {
  return Array.isArray(raw) ? raw : [];
}

function accountsOf(schedule: Row): SeedAccount[] {
  const accounts: SeedAccount[] = [];
  for (const provider of SOCIAL_PROVIDERS) {
    const raw = schedule[SCHEDULE_ACCOUNT_COLUMNS[provider]];
    if (!Array.isArray(raw)) continue;
    for (const accountId of raw) {
      if (typeof accountId === 'string' && accountId !== '') accounts.push({ provider, accountId });
    }
  }
  return accounts;
}

function uploadIdOf(slot: Row): string | null {
  const mediaRef = text(slot.media_ref);
  return slot.media_kind === 'upload' && mediaRef !== null && isUuid(mediaRef) ? mediaRef : null;
}

async function uploadStored(slot: Row, reads: TargetReads): Promise<boolean> {
  if (slot.media_kind !== 'upload' || text(slot.media_ref) === null) return true;
  const uploadId = uploadIdOf(slot);
  if (uploadId === null) return false;
  const upload = await reads.upload(uploadId);
  return upload !== null && upload.status === STORED_UPLOAD_STATUS;
}

async function targetOf(row: Row, reads: TargetReads): Promise<SeedableTarget> {
  const scheduleId = text(row.schedule_id);
  if (scheduleId === null || text(row.slot_at) === null) {
    throw new Error('scheduled_posts seed read returned a row without a schedule or a slot time');
  }
  const mediaStored = await uploadStored(row, reads);
  const schedule = await reads.schedule(scheduleId);
  return {
    slot: {
      status: text(row.status),
      slotAt: String(row.slot_at),
      mediaKind: text(row.media_kind),
      mediaStored,
      outcomes: outcomeRows(row.publish_outcomes),
      privacy: text(row.youtube_privacy),
      scheduleMode: isScheduleMode(row.schedule_mode) ? row.schedule_mode : null,
    },
    accounts: schedule === null ? [] : accountsOf(schedule),
  };
}

async function readRow(supabase: SupabaseClient, table: string, columns: string, id: string): Promise<Row | null> {
  const { data, error } = await supabase.from(table).select(columns).eq('id', id).maybeSingle();
  if (error) throw new Error(`${table} seed read failed: ${error.message}`);
  return isRow(data) ? data : null;
}

async function readRows(supabase: SupabaseClient, table: string, columns: string, ids: readonly (string | null)[]): Promise<Map<string, Row>> {
  const unique = [...new Set(ids.filter((id) => id !== null))];
  const rows = new Map<string, Row>();
  if (unique.length === 0) return rows;
  const { data, error } = await supabase.from(table).select(columns).in('id', unique);
  if (error) throw new Error(`${table} seed batch read failed: ${error.message}`);
  if (!Array.isArray(data)) throw new Error(`${table} seed batch read returned no list`);
  for (const row of data as unknown[]) {
    if (isRow(row) && typeof row.id === 'string') rows.set(row.id, row);
  }
  return rows;
}

export function createNativeSeedStore(supabase: SupabaseClient): NativeSeedStore {
  return {
    async readTarget(slotId): Promise<SeedableTarget | null> {
      const row = await readRow(supabase, 'scheduled_posts', SLOT_COLUMNS, slotId);
      if (row === null) return null;
      return targetOf(row, {
        upload: (id) => readRow(supabase, 'video_uploads', UPLOAD_COLUMNS, id),
        schedule: (id) => readRow(supabase, 'schedules', SCHEDULE_COLUMNS, id),
      });
    },
    async appendOutcomes(slotId, appended) {
      const row = await readRow(supabase, 'scheduled_posts', SLOT_COLUMNS, slotId);
      if (row === null) return;
      const outcomes = [...outcomeRows(row.publish_outcomes), ...appended];
      const { error } = await supabase.from('scheduled_posts').update({ publish_outcomes: outcomes }).eq('id', slotId);
      if (error) throw new Error(`scheduled_posts outcome seed failed: ${error.message}`);
    },
  };
}

async function createBatchSeedStore(supabase: SupabaseClient, slotIds: readonly string[]): Promise<NativeSeedStore> {
  const slots = await readRows(supabase, 'scheduled_posts', SLOT_COLUMNS, slotIds);
  const rows = [...slots.values()];
  const [uploads, schedules] = await Promise.all([
    readRows(supabase, 'video_uploads', UPLOAD_COLUMNS, rows.map(uploadIdOf)),
    readRows(supabase, 'schedules', SCHEDULE_COLUMNS, rows.map((row) => text(row.schedule_id))),
  ]);
  const reads: TargetReads = {
    upload: async (id) => uploads.get(id) ?? null,
    schedule: async (id) => schedules.get(id) ?? null,
  };
  return {
    ...createNativeSeedStore(supabase),
    async readTarget(slotId) {
      const row = slots.get(slotId);
      return row === undefined ? null : targetOf(row, reads);
    },
  };
}

function seedDeps(): NativeSeedDeps {
  return { store: createNativeSeedStore(createSupabaseServiceClient()), clock: () => new Date() };
}

function seedFailed(slotId: string, error: unknown): void {
  logger.warn('[native] the upload step was not seeded; the network upload waits for the next repair', {
    slotId,
    error: error instanceof Error ? error.message : 'unknown error',
  });
}

export async function seedNativeSlot(slotId: string): Promise<SeedSlotResult> {
  if (!isWakeupDispatch()) return 'skipped';
  try {
    return await seedNativeSlotWith(seedDeps(), slotId);
  } catch (error) {
    seedFailed(slotId, error);
    return 'failed';
  }
}

export async function seedNativeSlots(slotIds: readonly string[]): Promise<SeedSlotResult[]> {
  const unique = [...new Set(slotIds)];
  if (!isWakeupDispatch()) return unique.map(() => 'skipped');
  if (unique.length === 0) return [];
  let deps: NativeSeedDeps;
  try {
    deps = { store: await createBatchSeedStore(createSupabaseServiceClient(), unique), clock: () => new Date() };
  } catch (error) {
    seedFailed(unique.join(','), error);
    return unique.map(() => 'failed');
  }
  return Promise.all(
    unique.map(async (slotId) => {
      try {
        return await seedNativeSlotWith(deps, slotId);
      } catch (error) {
        seedFailed(slotId, error);
        return 'failed' as const;
      }
    }),
  );
}
