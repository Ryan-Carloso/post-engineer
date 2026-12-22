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
const SCHEDULE_COLUMNS = ['providers', ...Object.values(SCHEDULE_ACCOUNT_COLUMNS)].join(', ');
const STORED_UPLOAD_STATUS = 'ready';

interface SlotRow {
  schedule_id: unknown;
  status: unknown;
  slot_at: unknown;
  media_kind: unknown;
  media_ref: unknown;
  publish_outcomes: unknown;
  youtube_privacy: unknown;
  schedule_mode: unknown;
}

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function outcomeRows(raw: unknown): unknown[] {
  return Array.isArray(raw) ? raw : [];
}

function accountsOf(schedule: Record<string, unknown>): SeedAccount[] {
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

async function uploadStored(supabase: SupabaseClient, mediaKind: string | null, mediaRef: string | null): Promise<boolean> {
  if (mediaKind !== 'upload' || mediaRef === null) return true;
  if (!isUuid(mediaRef)) return false;
  const { data, error } = await supabase.from('video_uploads').select('status').eq('id', mediaRef).maybeSingle();
  if (error) throw new Error(`video_uploads status read failed: ${error.message}`);
  return isRow(data) && data.status === STORED_UPLOAD_STATUS;
}

async function readSlotRow(supabase: SupabaseClient, slotId: string): Promise<SlotRow | null> {
  const { data, error } = await supabase.from('scheduled_posts').select(SLOT_COLUMNS).eq('id', slotId).maybeSingle();
  if (error) throw new Error(`scheduled_posts seed read failed: ${error.message}`);
  return isRow(data) ? (data as SlotRow) : null;
}

async function readAccounts(supabase: SupabaseClient, scheduleId: string): Promise<SeedAccount[]> {
  const { data, error } = await supabase.from('schedules').select(SCHEDULE_COLUMNS).eq('id', scheduleId).maybeSingle();
  if (error) throw new Error(`schedules seed read failed: ${error.message}`);
  return isRow(data) ? accountsOf(data) : [];
}

export function createNativeSeedStore(supabase: SupabaseClient): NativeSeedStore {
  return {
    async readTarget(slotId): Promise<SeedableTarget | null> {
      const row = await readSlotRow(supabase, slotId);
      if (row === null) return null;
      const scheduleId = text(row.schedule_id);
      if (scheduleId === null || text(row.slot_at) === null) {
        throw new Error('scheduled_posts seed read returned a row without a schedule or a slot time');
      }
      const mediaKind = text(row.media_kind);
      return {
        slot: {
          status: text(row.status),
          slotAt: String(row.slot_at),
          mediaKind,
          mediaStored: await uploadStored(supabase, mediaKind, text(row.media_ref)),
          outcomes: outcomeRows(row.publish_outcomes),
          privacy: text(row.youtube_privacy),
          scheduleMode: isScheduleMode(row.schedule_mode) ? row.schedule_mode : null,
        },
        accounts: await readAccounts(supabase, scheduleId),
      };
    },
    async appendOutcomes(slotId, appended) {
      const row = await readSlotRow(supabase, slotId);
      if (row === null) return;
      const outcomes = [...outcomeRows(row.publish_outcomes), ...appended];
      const { error } = await supabase.from('scheduled_posts').update({ publish_outcomes: outcomes }).eq('id', slotId);
      if (error) throw new Error(`scheduled_posts outcome seed failed: ${error.message}`);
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
    deps = seedDeps();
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
