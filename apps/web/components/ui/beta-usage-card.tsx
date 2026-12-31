'use client';

import { useI18n } from '@/lib/i18n/provider';
import { betaMonthlyPostLimitLabel } from '@/lib/beta-limits';
import { LANGUAGE_TAGS } from '@/lib/relative-time';
import { RollingNumber } from '@/components/motion/rolling-number';
import { cn } from '@/lib/utils';
import { WHATSAPP_GROUP_URL } from '@/lib/public-links';
import { Badge } from '@/components/ui/badge';

export type BetaUsageState =
  | { kind: 'admitted'; published: number; limit: number | null; resetsAt: Date }
  | { kind: 'waiting' };

const NEAR_LIMIT_RATIO = 0.9;

function usageToneClass(reached: boolean, near: boolean): string {
  if (reached) return 'bg-destructive-solid';
  if (near) return 'bg-warning';
  return 'bg-brand';
}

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
      <p className="flex items-baseline justify-between gap-2 text-xs text-muted-text">
        <span>{t('access.usageBadge')}</span>
        <span data-testid="beta-usage-count" className="font-semibold text-ink tabular-nums">
          <RollingNumber value={String(shown)} amount={shown} />/{label}
        </span>
      </p>
      {limit !== null && (
        <div
          role="progressbar"
          aria-label={t('access.usageProgressLabel')}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={shown}
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken"
        >
          <div
            data-testid="beta-usage-bar"
            className={cn('h-full rounded-full transition-[width]', usageToneClass(reached, near))}
            style={{ width: `${Math.round(ratio * 100)}%` }}
          />
        </div>
      )}
      {reached || near ? (
        <p className={cn('mt-2 text-xs leading-snug font-medium', reached ? 'text-destructive' : 'text-muted-text')}>
          {t(reached ? 'access.usageLimitReached' : 'access.usageResets', { date })}
        </p>
      ) : null}
    </>
  );
}

function WaitingNotice() {
  const { t } = useI18n();
  return (
    <>
      <Badge variant="warning" className="gap-1.5">
        <span className="size-1.5 rounded-full bg-warning" aria-hidden />
        {t('access.betaFullBadge')}
      </Badge>
      <p className="mt-2 text-xs leading-snug text-muted-text">{t('access.betaFullText')}</p>
      <a
        href={WHATSAPP_GROUP_URL}
        target="_blank"
        rel="noreferrer"
        data-testid="beta-waiting-group"
        className="mt-2 inline-flex text-xs font-semibold text-ink underline underline-offset-4"
      >
        {t('access.communityWhatsappGroup')}
      </a>
    </>
  );
}

export function BetaUsageCard({ state }: { state: BetaUsageState }) {
  return (
    <section data-testid="beta-usage-card" className="px-2">
      {state.kind === 'admitted' && <AdmittedUsage published={state.published} limit={state.limit} resetsAt={state.resetsAt} />}
      {state.kind === 'waiting' && <WaitingNotice />}
    </section>
  );
}
