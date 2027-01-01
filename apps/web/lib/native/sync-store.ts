import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { isJsonRecord } from '@/lib/json-record';
import { getNativeAdapter } from '@/lib/native/adapter';
import { CANCELLABLE_STATUSES, type NativeSyncDeps, type NativeSyncSlot, type NativeOutcome } from '@/lib/native/sync';
import { isNativeNetwork, parseNativeState, type NativeNetwork } from '@/lib/native/types';
import { createPublisherStore } from '@/lib/publisher/store';
import { loadOutcomes } from '@/lib/publisher/types';
import { mapIdBatches, readAllIds } from '@/lib/supabase/id-batches';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const SLOT_COLUMNS =
  'id, user_id, slot_at, publish_not_before, media_kind, title, description, youtube_tags, publish_outcomes';

const USER_PAGE_SIZE = 200;
const SETTLED_NATIVE_STATUSES: readonly unknown[] = ['confirmed', 'cancelled'];

const LIVE_NATIVE_FILTER = CANCELLABLE_STATUSES.map(
  (status) => `publish_outcomes.cs.${JSON.stringify([{ native: { status } }])}`,
).join(',');

interface SlotRow {
  id: string;
  user_id: string | null;
  slot_at: string | null;
  publish_not_before: string | null;
  media_kind: string | null;
  title: string | null;
  description: string | null;
  youtube_tags: string[] | null;
  publish_outcomes: unknown;
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function tagsOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const tags = value.filter((tag): tag is string => typeof tag === 'string' && tag !== '');
  return tags.length === 0 ? null : tags;
}

export function nativeSyncSlotOf(row: unknown): NativeSyncSlot | null {
  if (typeof row !== 'object' || row === null) return null;
  const record = row as SlotRow;
  const userId = textOf(record.user_id);
  if (typeof record.id !== 'string' || record.id === '' || userId === null) return null;
  return {
    id: record.id,
    userId,
    slotAt: textOf(record.slot_at),
    publishNotBefore: textOf(record.publish_not_before),
    mediaKind: textOf(record.media_kind),
    title: textOf(record.title),
    description: textOf(record.description),
    tags: tagsOf(record.youtube_tags),
    outcomes: loadOutcomes(record.publish_outcomes),
  };
}

function slotsOf(rows: unknown): NativeSyncSlot[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const slot = nativeSyncSlotOf(row);
    return slot === null ? [] : [slot];
  });
}

export async function loadNativeSyncSlot(
  supabase: SupabaseClient,
  slotId: string,
  userId: string,
): Promise<NativeSyncSlot | null> {
  const { data, error } = await supabase
    .from('scheduled_posts')
    .select(SLOT_COLUMNS)
    .eq('id', slotId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(`scheduled_posts native read failed: ${error.message}`);
  return nativeSyncSlotOf(data);
}

export async function loadNativeSyncSlotsOfSchedule(
  supabase: SupabaseClient,
  scheduleId: string,
  userId: string,
): Promise<NativeSyncSlot[]> {
  const { data, error } = await supabase
    .from('scheduled_posts')
    .select(SLOT_COLUMNS)
    .eq('schedule_id', scheduleId)
    .eq('user_id', userId);
  if (error) throw new Error(`scheduled_posts native read failed: ${error.message}`);
  return slotsOf(data);
}

export async function loadLiveNativeSlotIds(
  supabase: SupabaseClient,
  scheduleIds: readonly string[],
  userId: string,
): Promise<string[]> {
  const batches = await mapIdBatches(scheduleIds, (batch) =>
    readAllIds(() =>
      supabase
        .from('scheduled_posts')
        .select('id', { count: 'exact' })
        .in('schedule_id', batch)
        .eq('user_id', userId)
        .or(LIVE_NATIVE_FILTER),
    ),
  );
  return batches.flat();
}

export interface NativeUserSlot {
  slot: NativeSyncSlot;
  unreadable: NativeNetwork[];
}

function unreadableNetworks(outcomes: unknown): NativeNetwork[] {
  if (!Array.isArray(outcomes)) return [];
  return outcomes.filter(isJsonRecord).flatMap((outcome) => {
    const { native, provider } = outcome;
    if (!isJsonRecord(native) || SETTLED_NATIVE_STATUSES.includes(native.status)) return [];
    if (parseNativeState(native) !== null) return [];
    const network = isNativeNetwork(native.network) ? native.network : provider;
    return isNativeNetwork(network) ? [network] : [];
  });
}

export async function loadNativeSyncSlotsOfUser(
  supabase: SupabaseClient,
  userId: string,
  afterId: string | null,
): Promise<NativeUserSlot[]> {
  const owned = supabase.from('scheduled_posts').select(SLOT_COLUMNS).eq('user_id', userId);
  const { data, error } = await (afterId === null ? owned : owned.gt('id', afterId))
    .order('id', { ascending: true })
    .limit(USER_PAGE_SIZE);
  if (error) throw new Error(`scheduled_posts native read failed: ${error.message}`);
  return data.flatMap((row) => {
    const slot = nativeSyncSlotOf(row);
    return slot === null ? [] : [{ slot, unreadable: unreadableNetworks(row.publish_outcomes) }];
  });
}

export function nativeOutcomeOf(
  slot: NativeSyncSlot,
  provider: string,
  accountId: string,
): NativeOutcome | null {
  for (const outcome of slot.outcomes) {
    if (outcome.native === undefined) continue;
    if (outcome.native.network !== provider || outcome.accountId !== accountId) continue;
    return outcome as NativeOutcome;
  }
  return null;
}

export async function loadNativeSyncSlotsOfAccount(
  supabase: SupabaseClient,
  userId: string,
  provider: string,
  accountId: string,
): Promise<NativeSyncSlot[]> {
  const slotIds = await readAllIds(() =>
    supabase.from('scheduled_posts').select('id', { count: 'exact' }).eq('user_id', userId).or(LIVE_NATIVE_FILTER),
  );
  const batches = await mapIdBatches(slotIds, async (batch) => {
    const { data, error } = await supabase.from('scheduled_posts').select(SLOT_COLUMNS).eq('user_id', userId).in('id', batch);
    if (error) throw new Error(`scheduled_posts native read failed: ${error.message}`);
    return slotsOf(data);
  });
  return batches.flat().filter((slot) => nativeOutcomeOf(slot, provider, accountId) !== null);
}

export function nativeSyncDeps(): NativeSyncDeps {
  const store = createPublisherStore(createSupabaseServiceClient());
  return {
    adapter: (network) => getNativeAdapter(network),
    saveOutcomes: (slotId, outcomes) => store.updateSlot(slotId, { publish_outcomes: outcomes }),
    clock: () => new Date(),
  };
}
