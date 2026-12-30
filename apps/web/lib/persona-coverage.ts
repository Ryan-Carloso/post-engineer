import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadPinterestDefaultBoards } from './pinterest-default-board';
import { getPersonaDefaultAccounts } from './persona-publishing-accounts';
import { isSocialProvider, type SocialProvider } from './providers/registry';
import {
  boundProvidersOf,
  personaCoverageGaps,
  type CoverageGap,
} from './coverage-warning';

const PERSONA_COVERAGE_WINDOW_DAYS = 7;
const SAME_POST_WINDOW_MS = 10 * 60 * 1000;

const ACTIVE_SLOT_STATUSES = new Set(['pending', 'generating', 'ready', 'publishing', 'published']);
const SCHEDULE_SCAN_LIMIT = 200;
const SLOT_SCAN_LIMIT = 1000;

export interface PersonaCoverage {
  boundProviders: SocialProvider[];
  recentProviders: SocialProvider[];
  providersAtSameTime: SocialProvider[];
  pinterestHasBoard: boolean;
  gaps: CoverageGap[];
}

interface ScheduleCoverageRow {
  id: string;
  providers: string[] | null;
}

interface SlotCoverageRow {
  schedule_id: string;
  status: string;
  slot_at: string;
  published_at: string | null;
}

function isRecentSlot(slot: SlotCoverageRow, sinceIso: string): boolean {
  return (
    (typeof slot.published_at === 'string' && slot.published_at >= sinceIso) ||
    (typeof slot.slot_at === 'string' && slot.slot_at >= sinceIso)
  );
}

function providersOfActiveSlots(
  schedules: ScheduleCoverageRow[],
  slots: SlotCoverageRow[],
): SocialProvider[] {
  const providersBySchedule = new Map(
    schedules.map((row) => [row.id, Array.isArray(row.providers) ? row.providers : []]),
  );
  const found = new Set<SocialProvider>();
  for (const slot of slots) {
    if (!ACTIVE_SLOT_STATUSES.has(slot.status)) continue;
    const providers = providersBySchedule.get(slot.schedule_id);
    if (providers === undefined) continue;
    for (const provider of providers) {
      if (isSocialProvider(provider)) found.add(provider);
    }
  }
  return [...found];
}

function samePostWindow(postAt: Date): string {
  const from = new Date(postAt.getTime() - SAME_POST_WINDOW_MS).toISOString();
  const to = new Date(postAt.getTime() + SAME_POST_WINDOW_MS).toISOString();
  return `and(slot_at.gte.${from},slot_at.lte.${to})`;
}

async function listSlots(
  supabase: SupabaseClient,
  userId: string,
  schedules: ScheduleCoverageRow[],
  window: string,
): Promise<SlotCoverageRow[]> {
  const slots: SlotCoverageRow[] = [];
  for (let offset = 0; ; offset += SLOT_SCAN_LIMIT) {
    const { data, error } = await supabase
      .from('scheduled_posts')
      .select('schedule_id, status, slot_at, published_at')
      .eq('user_id', userId)
      .in('schedule_id', schedules.map((row) => row.id))
      .or(window)
      .order('slot_at', { ascending: false })
      .range(offset, offset + SLOT_SCAN_LIMIT - 1);
    if (error) throw new Error(`Failed to list persona posts: ${error.message}`);
    const page = (Array.isArray(data) ? data : []) as SlotCoverageRow[];
    slots.push(...page);
    if (page.length < SLOT_SCAN_LIMIT) return slots;
  }
}

async function pinterestAccountsHaveBoards(
  supabase: SupabaseClient,
  userId: string,
  accountIds: readonly string[],
): Promise<boolean> {
  const boards = await loadPinterestDefaultBoards(supabase, userId, accountIds);
  return accountIds.every((accountId) => boards.has(accountId));
}

export async function getPersonaCoverage(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  now: Date,
  postAt: Date | null = null,
): Promise<PersonaCoverage> {
  const defaults = await getPersonaDefaultAccounts(supabase, personaId, userId);
  const boundProviders = boundProvidersOf(defaults);

  const schedules: ScheduleCoverageRow[] = [];
  for (let offset = 0; ; offset += SCHEDULE_SCAN_LIMIT) {
    const { data: scheduleData, error: scheduleError } = await supabase
      .from('schedules')
      .select('id, providers')
      .eq('user_id', userId)
      .eq('persona_id', personaId)
      .order('created_at', { ascending: false })
      .range(offset, offset + SCHEDULE_SCAN_LIMIT - 1);
    if (scheduleError) {
      throw new Error(`Failed to list persona schedules: ${scheduleError.message}`);
    }
    const page = (Array.isArray(scheduleData) ? scheduleData : []) as ScheduleCoverageRow[];
    schedules.push(...page);
    if (page.length < SCHEDULE_SCAN_LIMIT) break;
  }
  const pinterestHasBoard = await pinterestAccountsHaveBoards(supabase, userId, defaults.pinterest);
  if (schedules.length === 0) {
    return {
      boundProviders,
      recentProviders: [],
      providersAtSameTime: [],
      pinterestHasBoard,
      gaps: personaCoverageGaps({ boundProviders, recentProviders: [], pinterestHasBoard }),
    };
  }

  const sinceIso = new Date(now.getTime() - PERSONA_COVERAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const recentSlots = await listSlots(supabase, userId, schedules, `published_at.gte.${sinceIso},slot_at.gte.${sinceIso}`);
  const recentProviders = providersOfActiveSlots(schedules, recentSlots.filter((slot) => isRecentSlot(slot, sinceIso)));
  const providersAtSameTime = postAt === null
    ? []
    : providersOfActiveSlots(schedules, await listSlots(supabase, userId, schedules, samePostWindow(postAt)));
  return {
    boundProviders,
    recentProviders,
    providersAtSameTime,
    pinterestHasBoard,
    gaps: personaCoverageGaps({ boundProviders, recentProviders, pinterestHasBoard }),
  };
}
