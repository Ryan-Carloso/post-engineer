'use client';

import { PROVIDER_LABELS } from '@/lib/account-options';
import { useSlotDispatchRetryMutation } from '@/lib/api-slot-dispatch';
import { formatDateTime } from '@/lib/format-datetime';
import { useI18n } from '@/lib/i18n/provider';
import { InlineFieldError } from '@/components/ui/form-field';
import type { Locale, TranslationKey } from '@/lib/i18n';
import { STATUS_KEY, STATUS_STYLE, slotDisplayStatus } from '../status';

export function detailStatusView(
  status: string | undefined,
  nativeAt: string | null | undefined,
  timezone: string | undefined,
  hasAccess: boolean,
  locale: Locale,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): { label: string; style: string } {
  if (typeof nativeAt === 'string' && nativeAt !== '' && timezone !== undefined) {
    return {
      label: t('posts.nativeScheduled', {
        network: PROVIDER_LABELS.youtube,
        time: formatDateTime(nativeAt, locale, timezone),
      }),
      style: STATUS_STYLE.ready,
    };
  }
  const display = slotDisplayStatus(status ?? 'ready', hasAccess);
  const key = STATUS_KEY[display] ?? 'posts.statusScheduled';
  const style = STATUS_STYLE[display];
  return { label: t(key), style: style === undefined ? STATUS_STYLE.ready : style };
}

export const SlotDispatchNotice = ({
  slotId,
  dispatch,
  timezone,
  locale,
}: {
  slotId: string;
  dispatch: { scheduled: boolean; nativeYouTubeAt: string | null } | undefined;
  timezone: string;
  locale: Locale;
}) => {
  const nativeAt = dispatch?.nativeYouTubeAt;
  if (typeof nativeAt === 'string' && nativeAt !== '') {
    return <NativeYouTubeScheduleNotice publishAt={nativeAt} timezone={timezone} locale={locale} />;
  }
  if (dispatch?.scheduled === false) return <DispatchNotice slotId={slotId} />;
  return null;
};

export const NativeYouTubeScheduleNotice = ({
  publishAt,
  timezone,
  locale,
}: {
  publishAt: string;
  timezone: string;
  locale: Locale;
}) => {
  const { t } = useI18n();
  return (
    <section
      data-testid="native-youtube-schedule"
      aria-label={t('posts.nativeAccountsLabel')}
      className="mt-6 rounded-xl bg-card px-3.5 py-3 text-sm text-primary"
    >
      <p className="font-semibold">
        {t('posts.nativeScheduled', {
          network: PROVIDER_LABELS.youtube,
          time: formatDateTime(publishAt, locale, timezone),
        })}
      </p>
    </section>
  );
};

export const DispatchNotice = ({ slotId }: { slotId: string }) => {
  const { t } = useI18n();
  const retry = useSlotDispatchRetryMutation(slotId);

  return (
    <section
      role="alert"
      data-testid="dispatch-notice"
      aria-label={t('posts.dispatchMissingLabel')}
      className="mt-6 rounded-xl bg-sunken px-3.5 py-3 text-sm text-primary"
    >
      <p className="font-semibold">{t('posts.dispatchMissingLabel')}</p>
      <p className="mt-1 text-muted-foreground">{t('posts.dispatchMissingHint')}</p>
      <button
        type="button"
        data-testid="dispatch-retry"
        disabled={retry.isPending}
        onClick={() => retry.mutate()}
        className="mt-3 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-on-ink hover:bg-accent-hover disabled:opacity-50"
      >
        {retry.isPending ? t('posts.dispatchRetryPending') : t('posts.dispatchRetry')}
      </button>
      {retry.isError && (
        <InlineFieldError data-testid="dispatch-retry-error" message={t('posts.dispatchRetryError')} />
      )}
    </section>
  );
};
