import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  loadMastodonTextLimits,
  type MastodonTextLimitsByAccount,
} from '@/lib/publisher/mastodon-account-limits';
import {
  PublishPlanError,
  buildProviderPlan,
  validateProviderBindings,
  type ProviderPlan,
  type PublishMediaChoice,
} from '@/lib/publisher/plan';
import type { PublishSchedule } from '@/lib/publisher/types';

export type {
  MastodonLimitsByAccount,
  MastodonTextLimitsByAccount,
} from '@/lib/publisher/mastodon-account-limits';
export {
  loadMastodonAccountLimits,
  loadMastodonAccountLimitsForAccounts,
  loadMastodonTextLimits,
  loadMastodonTextLimitsForAccounts,
  mastodonTextLimitsOf,
  validateMastodonMediaAgainstAccounts,
  validateMastodonMediaLimitsForAccounts,
} from '@/lib/publisher/mastodon-account-limits';

interface YoutubeChoice {
  tags?: readonly string[] | null;
  privacy?: string | null;
}

export async function buildProviderPlanWithAccounts(
  supabase: SupabaseClient,
  provider: string,
  title: string,
  schedule: PublishSchedule,
  description: string,
  onlyAccounts: readonly string[] | null = null,
  youtube: YoutubeChoice = {},
  media: PublishMediaChoice | null = null,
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
  return buildProviderPlan(provider, title, schedule, description, onlyAccounts, youtube, media, mastodonLimits);
}

export async function validatePublishPlanWithAccounts(
  supabase: SupabaseClient,
  schedule: PublishSchedule,
  title: string,
  description: string,
  boundAccounts: Record<string, string[]> | null,
  youtube: YoutubeChoice = {},
  media: PublishMediaChoice | null = null,
): Promise<void> {
  if (schedule.providers.length === 0) throw new PublishPlanError('at least one publish provider is required');
  let mastodonLimits: MastodonTextLimitsByAccount = {};
  if (schedule.providers.includes('mastodon')) {
    mastodonLimits = await loadMastodonTextLimits(supabase, schedule.userId, schedule.accountIds.mastodon);
  }
  validateProviderBindings(schedule, title, description, boundAccounts, youtube, media, mastodonLimits);
}
