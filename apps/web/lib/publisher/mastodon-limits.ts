import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  mastodonLimitsFromMetadata,
  mastodonMediaProblem,
  type MastodonLimits,
  type MastodonTextLimits,
} from '@/lib/mastodon-text';
import {
  PublishPlanError,
  buildProviderPlan,
  validateProviderBindings,
  type ProviderPlan,
} from '@/lib/publisher/plan';
import type { PublishSchedule } from '@/lib/publisher/types';

export type MastodonTextLimitsByAccount = Record<string, MastodonTextLimits>;
export type MastodonLimitsByAccount = Record<string, MastodonLimits>;

export interface MastodonMediaFacts {
  contentType: string;
  sizeBytes: number;
}

interface YoutubeChoice {
  tags?: readonly string[] | null;
  privacy?: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function metadataOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

export function mastodonTextLimitsOf(limits: MastodonLimitsByAccount): MastodonTextLimitsByAccount {
  const text: MastodonTextLimitsByAccount = {};
  for (const [accountId, accountLimits] of Object.entries(limits)) {
    text[accountId] = {
      maxCharacters: accountLimits.maxCharacters,
      charactersReservedPerUrl: accountLimits.charactersReservedPerUrl,
    };
  }
  return text;
}

export async function loadMastodonAccountLimits(
  supabase: SupabaseClient,
  userId: string | null,
  accountIds: readonly string[],
): Promise<MastodonLimitsByAccount> {
  const ids = [...new Set(accountIds.filter((id) => id !== ''))];
  const limits: MastodonLimitsByAccount = {};
  if (ids.length === 0) return limits;
  if (userId === null || userId.trim() === '') {
    throw new PublishPlanError('mastodon publish limits are unavailable: the account owner is missing');
  }
  const { data, error } = await supabase
    .from('social_accounts')
    .select('provider_account_id, account_metadata')
    .eq('user_id', userId)
    .eq('provider', 'mastodon')
    .in('provider_account_id', ids);
  if (error) throw new Error(`Failed to load Mastodon account limits: ${error.message}`);
  const rows = data === null || data === undefined ? [] : data;
  for (const row of rows) {
    if (typeof row.provider_account_id !== 'string' || row.provider_account_id === '') continue;
    limits[row.provider_account_id] = mastodonLimitsFromMetadata(metadataOf(row.account_metadata));
  }
  for (const id of ids) {
    if (limits[id] === undefined) {
      throw new PublishPlanError(`mastodon publish limits are unavailable for account ${id}`);
    }
  }
  return limits;
}

export async function loadMastodonAccountLimitsForAccounts(
  supabase: SupabaseClient,
  userId: string | null,
  providers: readonly string[],
  accountIds: Readonly<Record<string, readonly string[] | undefined>>,
): Promise<MastodonLimitsByAccount> {
  if (!providers.includes('mastodon')) return {};
  const mastodonIds = accountIds.mastodon;
  return loadMastodonAccountLimits(supabase, userId, mastodonIds === undefined ? [] : mastodonIds);
}

export async function loadMastodonTextLimits(
  supabase: SupabaseClient,
  userId: string | null,
  accountIds: readonly string[],
): Promise<MastodonTextLimitsByAccount> {
  return mastodonTextLimitsOf(await loadMastodonAccountLimits(supabase, userId, accountIds));
}

export async function loadMastodonTextLimitsForAccounts(
  supabase: SupabaseClient,
  userId: string | null,
  providers: readonly string[],
  accountIds: Readonly<Record<string, readonly string[] | undefined>>,
): Promise<MastodonTextLimitsByAccount> {
  if (!providers.includes('mastodon')) return {};
  const mastodonIds = accountIds.mastodon;
  return loadMastodonTextLimits(supabase, userId, mastodonIds === undefined ? [] : mastodonIds);
}

export function validateMastodonMediaLimitsForAccounts(
  accountIds: readonly string[],
  limitsByAccount: MastodonLimitsByAccount,
  media: MastodonMediaFacts,
): void {
  if (accountIds.length === 0) return;
  for (const accountId of accountIds) {
    const limits = limitsByAccount[accountId];
    if (limits === undefined) {
      throw new PublishPlanError(`mastodon publish media limits are unavailable for account ${accountId}`);
    }
    const problem = mastodonMediaProblem(media.contentType, media.sizeBytes, limits);
    if (problem !== null) {
      throw new PublishPlanError(`mastodon publish media for account ${accountId}: ${problem}`);
    }
  }
}

export async function validateMastodonMediaAgainstAccounts(
  supabase: SupabaseClient,
  userId: string | null,
  accountIds: readonly string[],
  media: MastodonMediaFacts,
): Promise<void> {
  if (accountIds.length === 0) return;
  const limits = await loadMastodonAccountLimits(supabase, userId, accountIds);
  validateMastodonMediaLimitsForAccounts(accountIds, limits, media);
}

export async function buildProviderPlanWithAccounts(
  supabase: SupabaseClient,
  provider: string,
  title: string,
  schedule: PublishSchedule,
  description: string,
  onlyAccounts: readonly string[] | null = null,
  youtube: YoutubeChoice = {},
): Promise<ProviderPlan> {
  let mastodonLimits: MastodonTextLimitsByAccount = {};
  if (provider === 'mastodon') {
    const real = onlyAccounts === null ? [] : onlyAccounts.filter((id) => id !== '');
    mastodonLimits = await loadMastodonTextLimits(
      supabase,
      schedule.userId,
      real.length > 0 ? real : schedule.accountIds.mastodon,
    );
  }
  return buildProviderPlan(provider, title, schedule, description, onlyAccounts, youtube, mastodonLimits);
}

export async function validatePublishPlanWithAccounts(
  supabase: SupabaseClient,
  schedule: PublishSchedule,
  title: string,
  description: string,
  boundAccounts: Record<string, string[]> | null,
  youtube: YoutubeChoice = {},
): Promise<void> {
  if (schedule.providers.length === 0) throw new PublishPlanError('at least one publish provider is required');
  let mastodonLimits: MastodonTextLimitsByAccount = {};
  if (schedule.providers.includes('mastodon')) {
    mastodonLimits = await loadMastodonTextLimits(supabase, schedule.userId, schedule.accountIds.mastodon);
  }
  validateProviderBindings(schedule, title, description, boundAccounts, youtube, mastodonLimits);
}
