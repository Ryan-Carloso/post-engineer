import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { getPersonaDefaultAccounts } from './persona-publishing-accounts';
import { isSocialProvider, type SocialProvider } from './providers/registry';
import {
  boundProvidersOf,
  personaCoverageGaps,
  type CoverageGap,
} from './coverage-warning';

const PERSONA_COVERAGE_WINDOW_DAYS = 7;

const ACTIVE_SLOT_STATUSES = new Set(['pending', 'generating', 'ready', 'publishing', 'published']);
const SCHEDULE_SCAN_LIMIT = 200;
const SLOT_SCAN_LIMIT = 1000;

export interface PersonaCoverage {
  boundProviders: SocialProvider[];
  recentProviders: SocialProvider[];
  pinterestHasBoard: boolean;
  gaps: CoverageGap[];
}

interface ScheduleCoverageRow {
  id: string;
  providers: string[] | null;
  pinterest_board_id: string | null;
}

interface SlotCoverageRow {
  schedule_id: string;
  status: string;
  slot_at: string;
  published_at: string | null;
}

function slotCountsForCoverage(slot: SlotCoverageRow, sinceIso: string): boolean {
  if (!ACTIVE_SLOT_STATUSES.has(slot.status)) return false;
  return (
    (typeof slot.published_at === 'string' && slot.published_at >= sinceIso) ||
    (typeof slot.slot_at === 'string' && slot.slot_at >= sinceIso)
  );
}

function recentProvidersFor(
  schedules: ScheduleCoverageRow[],
  slots: SlotCoverageRow[],
  sinceIso: string,
): SocialProvider[] {
  const providersBySchedule = new Map(
    schedules.map((row) => [row.id, Array.isArray(row.providers) ? row.providers : []]),
  );
  const recent = new Set<SocialProvider>();
  for (const slot of slots) {
    if (!slotCountsForCoverage(slot, sinceIso)) continue;
    const providers = providersBySchedule.get(slot.schedule_id);
    if (providers === undefined) continue;
    for (const provider of providers) {
      if (isSocialProvider(provider)) recent.add(provider);
    }
  }
  return [...recent];
}

export async function getPersonaCoverage(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  now: Date,
): Promise<PersonaCoverage> {
  const defaults = await getPersonaDefaultAccounts(supabase, personaId, userId);
  const boundProviders = boundProvidersOf(defaults);

  const schedules: ScheduleCoverageRow[] = [];
  for (let offset = 0; ; offset += SCHEDULE_SCAN_LIMIT) {
    const { data: scheduleData, error: scheduleError } = await supabase
      .from('schedules')
      .select('id, providers, pinterest_board_id')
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
  const pinterestHasBoard = schedules.some(
    (row) => typeof row.pinterest_board_id === 'string' && row.pinterest_board_id.trim() !== '',
  );
  if (schedules.length === 0) {
    return {
      boundProviders,
      recentProviders: [],
      pinterestHasBoard,
      gaps: personaCoverageGaps({ boundProviders, recentProviders: [], pinterestHasBoard }),
    };
  }

  const sinceIso = new Date(now.getTime() - PERSONA_COVERAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const slots: SlotCoverageRow[] = [];
  for (let offset = 0; ; offset += SLOT_SCAN_LIMIT) {
    const { data: slotData, error: slotError } = await supabase
      .from('scheduled_posts')
      .select('schedule_id, status, slot_at, published_at')
      .eq('user_id', userId)
      .in('schedule_id', schedules.map((row) => row.id))
      .or(`published_at.gte.${sinceIso},slot_at.gte.${sinceIso}`)
      .order('slot_at', { ascending: false })
      .range(offset, offset + SLOT_SCAN_LIMIT - 1);
    if (slotError) {
      throw new Error(`Failed to list persona posts: ${slotError.message}`);
    }
    const page = (Array.isArray(slotData) ? slotData : []) as SlotCoverageRow[];
    slots.push(...page);
    if (page.length < SLOT_SCAN_LIMIT) break;
  }
  const recentProviders = recentProvidersFor(schedules, slots, sinceIso);
  return {
    boundProviders,
    recentProviders,
    pinterestHasBoard,
    gaps: personaCoverageGaps({ boundProviders, recentProviders, pinterestHasBoard }),
  };
}
