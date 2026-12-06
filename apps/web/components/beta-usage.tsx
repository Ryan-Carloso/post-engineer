'use client';

import { BetaUsageCard, type BetaUsageState } from '@/components/ui/beta-usage-card';
import { useAccessQuery, type AccessSnapshot } from '@/lib/access-query';
import { nextUtcMonthStart } from '@/lib/beta-limits';
import { DISCORD_INVITE_URL, GITHUB_URL, whatsappUrl } from '@/lib/public-links';
import { useI18n } from '@/lib/i18n/provider';
import { useMounted } from '@/hooks/use-mounted';

function usageState(snapshot: AccessSnapshot, now: Date): BetaUsageState {
  if (snapshot.reason !== 'beta') return { kind: 'community' };
  if (!snapshot.active) return { kind: 'waiting' };
  return {
    kind: 'admitted',
    published: snapshot.publishedThisMonth,
    limit: snapshot.monthlyLimit,
    resetsAt: nextUtcMonthStart(now),
  };
}

export function BetaUsage() {
  const { t } = useI18n();
  const mounted = useMounted();
  const access = useAccessQuery();
  if (!mounted || access.data === undefined || access.data === null) return null;
  return <BetaUsageCard state={usageState(access.data, new Date())} whatsappUrl={whatsappUrl(t('pricing.whatsappHelp'))} discordUrl={DISCORD_INVITE_URL} githubUrl={GITHUB_URL} />;
}
