'use client';

import { useI18n } from '@/lib/i18n/provider';
import { betaMonthlyPostLimitLabel } from '@/lib/beta-limits';
import { LANGUAGE_TAGS } from '@/lib/relative-time';
import { cn } from '@/lib/utils';
import { CommunityLinks } from '@/components/ui/community-links';

export type BetaUsageState =
  | { kind: 'admitted'; published: number; limit: number | null; resetsAt: Date }
  | { kind: 'waiting' }
  | { kind: 'community' };

export interface BetaUsageCardProps {
  state: BetaUsageState;
  whatsappUrl: string;
  discordUrl: string;
  githubUrl: string;
}

const NEAR_LIMIT_RATIO = 0.9;

function AdmittedUsage({ published, limit, resetsAt }: { published: number; limit: number | null; resetsAt: Date }) {
  const { t, locale } = useI18n();
  const label = betaMonthlyPostLimitLabel(limit);
  const shown = limit === null ? published : Math.min(published, limit);
  const ratio = limit !== null && limit > 0 ? shown / limit : 1;
  const reached = limit !== null && published >= limit;
  const near = !reached && limit !== null && ratio >= NEAR_LIMIT_RATIO;
  const date = new Intl.DateTimeFormat(LANGUAGE_TAGS[locale], { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(resetsAt);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-bold tracking-wide text-brand uppercase">
          <span className="size-1.5 rounded-full bg-brand" aria-hidden />
          {t('access.usageBadge')}
        </span>
        <span data-testid="beta-usage-count" className="text-xs font-bold text-ink tabular-nums">
          {shown}/{label}
        </span>
      </div>
      {limit !== null && (
        <div
          role="progressbar"
          aria-label={t('access.usageProgressLabel')}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={shown}
          className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-sunken"
        >
          <div
            data-testid="beta-usage-bar"
            className={cn('h-full rounded-full transition-[width]', reached ? 'bg-destructive' : near ? 'bg-warning' : 'bg-brand')}
            style={{ width: `${Math.round(ratio * 100)}%` }}
          />
        </div>
      )}
      {reached ? (
        <p className="mt-2 text-xs leading-snug font-semibold text-destructive">{t('access.usageLimitReached', { date })}</p>
      ) : (
        <>
          <p className="mt-2 text-xs leading-snug text-ink">{t('access.usageCount', { published: shown, limit: label })}</p>
          <p className="text-[11px] leading-snug text-faint">{t('access.usageResets', { date })}</p>
        </>
      )}
    </>
  );
}

function WaitingNotice() {
  const { t } = useI18n();
  return (
    <>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-bold tracking-wide text-warning uppercase">
        <span className="size-1.5 rounded-full bg-warning" aria-hidden />
        {t('access.betaFullBadge')}
      </span>
      <p className="mt-2 text-xs leading-snug text-muted-text">{t('access.betaFullText')}</p>
    </>
  );
}

export function BetaUsageCard({ state, whatsappUrl, discordUrl, githubUrl }: BetaUsageCardProps) {
  return (
    <section data-testid="beta-usage-card" className="rounded-2xl border border-hairline bg-surface p-3">
      {state.kind === 'admitted' && <AdmittedUsage published={state.published} limit={state.limit} resetsAt={state.resetsAt} />}
      {state.kind === 'waiting' && <WaitingNotice />}
      <CommunityLinks
        whatsappUrl={whatsappUrl}
        discordUrl={discordUrl}
        githubUrl={githubUrl}
        className={state.kind === 'community' ? undefined : 'mt-3 border-t border-hairline pt-3'}
      />
    </section>
  );
}
