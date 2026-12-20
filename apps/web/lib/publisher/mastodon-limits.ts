import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  defaultMastodonLimits,
  mastodonLimitsFromMetadata,
  mastodonMediaProblem,
  type MastodonLimits,
  type MastodonTextLimits,
} from '@/lib/mastodon-text';
import {
  PublishPlanError,
  AccountNotBoundError,
  buildProviderPlan,
  type ProviderPlan,
} from '@/lib/publisher/plan';
import type { PublishSchedule } from '@/lib/publisher/types';
import { SOCIAL_PROVIDERS } from '@/lib/contracts/providers';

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
  accountIds: readonly string[],
): Promise<MastodonLimitsByAccount> {
  const ids = [...new Set(accountIds.filter((id) => id !== ''))];
  const limits: MastodonLimitsByAccount = {};
  if (ids.length === 0) return limits;
  const { data, error } = await supabase
    .from('social_accounts')
    .select('provider_account_id, account_metadata')
    .eq('provider', 'mastodon')
    .in('provider_account_id', ids);
  if (error) throw new Error(`Failed to load Mastodon account limits: ${error.message}`);
  for (const row of data ?? []) {
    if (typeof row.provider_account_id !== 'string' || row.provider_account_id === '') continue;
    limits[row.provider_account_id] = mastodonLimitsFromMetadata(metadataOf(row.account_metadata));
  }
  for (const id of ids) {
    if (limits[id] === undefined) limits[id] = defaultMastodonLimits();
  }
  return limits;
}

export async function loadMastodonAccountLimitsForAccounts(
  supabase: SupabaseClient,
  providers: readonly string[],
  accountIds: Readonly<Record<string, readonly string[] | undefined>>,
): Promise<MastodonLimitsByAccount> {
  if (!providers.includes('mastodon')) return {};
  const mastodonIds = accountIds.mastodon;
  return loadMastodonAccountLimits(supabase, mastodonIds === undefined ? [] : mastodonIds);
}

export async function loadMastodonTextLimits(
  supabase: SupabaseClient,
  accountIds: readonly string[],
): Promise<MastodonTextLimitsByAccount> {
  return mastodonTextLimitsOf(await loadMastodonAccountLimits(supabase, accountIds));
}

export async function loadMastodonTextLimitsForAccounts(
  supabase: SupabaseClient,
  providers: readonly string[],
  accountIds: Readonly<Record<string, readonly string[] | undefined>>,
): Promise<MastodonTextLimitsByAccount> {
  if (!providers.includes('mastodon')) return {};
  return loadMastodonTextLimits(supabase, accountIds.mastodon ?? []);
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
  accountIds: readonly string[],
  media: MastodonMediaFacts,
): Promise<void> {
  if (accountIds.length === 0) return;
  const limits = await loadMastodonAccountLimits(supabase, accountIds);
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
    mastodonLimits = await loadMastodonTextLimits(supabase, real.length > 0 ? real : schedule.accountIds.mastodon);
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
    mastodonLimits = await loadMastodonTextLimits(supabase, schedule.accountIds.mastodon);
  }
  for (const provider of schedule.providers) {
    if (!(SOCIAL_PROVIDERS as readonly string[]).includes(provider)) {
      throw new PublishPlanError(`unsupported publish provider: ${provider}`);
    }
    const plan = buildProviderPlan(provider, title, schedule, description, null, youtube, mastodonLimits);
    if (boundAccounts === null) continue;
    const bound = boundAccounts[provider] ?? [];
    for (const accountId of plan.accountIds) {
      if (!bound.includes(accountId)) {
        throw new AccountNotBoundError(
          `account ${accountId} is not bound to persona ${schedule.personaId ?? ''}: ` +
            'bind it to the persona or remove it from the schedule',
        );
      }
    }
  }
}
