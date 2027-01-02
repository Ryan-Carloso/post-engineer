'use client';

import Link from 'next/link';
import { CalendarPlus, Pencil, RotateCcw, TriangleAlert } from 'lucide-react';

import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { useRetrySlotMutation } from '@/lib/api-slot-retry';
import { useReplaceSlotMediaMutation } from '@/lib/api-replace-media';
import { resolveMediaContentType } from '@/lib/post-composer/compose';
import { uploadMediaFile } from '@/lib/post-composer/request';
import { useI18n } from '@/lib/i18n/provider';
import { FAILED_MEDIA_RETENTION_DAYS } from '@/lib/publisher/media-retention';
import { MAX_PUBLISH_ATTEMPTS } from '@/lib/publisher/constants';
import { providerLabel, type PublishProviderFailure, type PublishUserNotice } from '@/lib/publish-user-notice';
import { NEW_POST_HREF } from '../new-post-href';
import { PublishAccountNotices } from '../publish-user-notice';
import { markedFailureField } from './post-editor';

type SlotRetry = 'available' | 'media_expired' | null;

const EMPTY_PROVIDERS: readonly string[] = [];


function FailureDetails({ text }: { text: string }): React.ReactElement {
  const { t } = useI18n();
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-xs font-semibold text-destructive underline-offset-4 hover:underline">
        {t('posts.cardDetails')}
      </summary>
      <code className="mt-2 block font-mono text-xs leading-relaxed wrap-break-word whitespace-pre-wrap text-ink-soft">
        {text}
      </code>
    </details>
  );
}

function RetrySlotButton({ testId, pending, onClick, className }: { testId: string; pending: boolean; onClick: () => void; className: string }): React.ReactElement {
  const { t } = useI18n();
  return (
    <Button type="button" size="sm" className={className} data-testid={testId} onClick={onClick} disabled={pending}>
      <RotateCcw className="size-4" aria-hidden />
      {t('posts.retryButton')}
    </Button>
  );
}

function RetrySlotError({ show }: { show: boolean }): React.ReactElement | null {
  const { t } = useI18n();
  if (!show) return null;
  return <InlineFieldError message={t('posts.retryError')} />;
}

const EditPostButton = ({ secondary }: { secondary: boolean }) => {
  const { t } = useI18n();

  const handleClick = (): void => {
    document.dispatchEvent(new CustomEvent('post:edit-request'));
  };

  return (
    <Button type="button" size="sm" variant={secondary ? 'outline' : 'default'} className="min-h-0" data-testid="detail-edit-post" onClick={handleClick}>
      <Pencil className="size-4" aria-hidden />
      {t('posts.editPost')}
    </Button>
  );
};

const ReplaceMediaControl = ({ slotId }: { slotId: string }) => {
  const { t } = useI18n();
  const replace = useReplaceSlotMediaMutation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  const handleFile = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    const contentType = resolveMediaContentType(file);
    if (contentType === null) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setPercent(0);
    try {
      const uploaded = await uploadMediaFile(file, contentType, setPercent);
      replace.mutate(
        { slotId, uploadId: uploaded.uploadId },
        {
          onError: () => setFailed(true),
          onSettled: () => setPercent(null),
        },
      );
    } catch {
      setFailed(true);
      setPercent(null);
    }
  };

  return (
    <div className="mt-3">
      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,video/quicktime,image/jpeg,image/png"
        className="hidden"
        aria-label={t('posts.replaceMedia')}
        onChange={(event) => {
          void handleFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <Button
        type="button"
        size="sm"
        data-testid="detail-replace-media"
        onClick={() => inputRef.current?.click()}
        disabled={percent !== null || replace.isPending}
      >
        <Upload className="size-4" aria-hidden />
        {percent !== null || replace.isPending
          ? t('posts.replaceMediaUploading', { percent: percent ?? 100 })
          : t('posts.replaceMedia')}
      </Button>
      {(failed || replace.isError) && (
        <InlineFieldError message={t('posts.replaceMediaError')} />
      )}
    </div>
  );
};

function failureHeadline(
  status: string,
): 'posts.cardFailedPermanent' | 'posts.cardExpired' | 'posts.retryPartial' {
  if (status === 'failed') return 'posts.cardFailedPermanent';
  if (status === 'expired') return 'posts.cardExpired';
  return 'posts.retryPartial';
}

function providerUnavailableKey(
  provider: string,
): 'posts.failureProviderUnavailable' | 'posts.failureProviderUnavailableGeneric' {
  return provider === 'wordpress' ? 'posts.failureProviderUnavailable' : 'posts.failureProviderUnavailableGeneric';
}

type FailureCopyKey = 'posts.failureUploadLimit' | 'posts.failureUploadLimitDone' | 'posts.failureContentRejected' | 'posts.failureRejected' | 'posts.failureRetriesExhausted' | 'posts.failureUnknown' | 'posts.publishedLate' | 'posts.failureAccessLapsedRemoved' | 'posts.failureAccessLapsedKept' | 'posts.failureSuspended' | 'posts.failureScopes' | 'posts.failureSiteUrl' | 'posts.failurePermissionDenied' | 'posts.failureProviderUnavailable' | 'posts.failureProviderUnavailableGeneric' | 'posts.failureRetryAt' | 'posts.failurePlanRequired' | 'posts.failureAppTrial' | 'posts.failurePublicationPermission' | 'posts.failurePublicationNotFound' | 'posts.failureEndpointUnavailable' | 'posts.failureRcQuota' | 'posts.failureRcQuotaDone';

const SIMPLE_FAILURE_KEYS: Readonly<Record<string, FailureCopyKey>> = {
  published_late: 'posts.publishedLate',
  content_rejected: 'posts.failureContentRejected',
  publish_rejected: 'posts.failureRejected',
  account_suspended: 'posts.failureSuspended',
  insufficient_scopes: 'posts.failureScopes',
  invalid_site_url: 'posts.failureSiteUrl',
  permission_denied: 'posts.failurePermissionDenied',
  provider_plan_required: 'posts.failurePlanRequired',
  provider_app_trial: 'posts.failureAppTrial',
  publication_permission_denied: 'posts.failurePublicationPermission',
  publication_not_found: 'posts.failurePublicationNotFound',
  endpoint_unavailable: 'posts.failureEndpointUnavailable',
  access_lapsed_removed: 'posts.failureAccessLapsedRemoved',
  access_lapsed_kept: 'posts.failureAccessLapsedKept',
};

export function failureCopy(
  t: (key: FailureCopyKey, vars?: Record<string, string | number>) => string,
  failure: PublishProviderFailure,
): string {
  const provider = providerLabel(failure.provider);
  const retryLine = failure.nextRetryAt === undefined ? '' : ` ${t('posts.failureRetryAt', { retryAt: failure.nextRetryAt })}`;
  if (failure.code === 'upload_limit') {
    const finished = failure.status !== 'retrying';
    return `${t(finished ? 'posts.failureUploadLimitDone' : 'posts.failureUploadLimit', { provider })}${retryLine}`;
  }
  if (failure.code === 'rc_quota') {
    const finished = failure.status !== 'retrying';
    return `${t(finished ? 'posts.failureRcQuotaDone' : 'posts.failureRcQuota', { provider })}${retryLine}`;
  }
  if (failure.code === 'retries_exhausted') return `${t('posts.failureRetriesExhausted', { provider, attempts: MAX_PUBLISH_ATTEMPTS })}${retryLine}`;
  if (failure.code === 'provider_unavailable') return t(providerUnavailableKey(failure.provider), { provider });
  return t(SIMPLE_FAILURE_KEYS[failure.code] ?? 'posts.failureUnknown', { provider });
}

export function visibleFailures(
  failures: readonly PublishProviderFailure[] | undefined,
  notices: readonly PublishUserNotice[] | undefined,
): PublishProviderFailure[] {
  const seen = new Set<string>();
  if (notices !== undefined) {
    for (const notice of notices) seen.add(`${notice.provider}:${notice.accountId}:${notice.code}`);
  }
  if (failures === undefined) return [];
  return failures.filter(
    (failure) => failure.code !== 'published_late' && !seen.has(`${failure.provider}:${failure.accountId}:${failure.code}`),
  );
}

export function PostFailureNotice({
  slotId,
  status,
  error,
  retry,
  userNotices,
  providerFailures,
  title,
  description,
  firstComment,
  providers = EMPTY_PROVIDERS,
  publishLinks = EMPTY_PROVIDERS,
}: {
  slotId: string;
  status: string;
  error?: string | null;
  retry: SlotRetry;
  userNotices?: readonly PublishUserNotice[];
  providerFailures?: readonly PublishProviderFailure[];
  title?: string | null;
  description?: string | null;
  firstComment?: string | null;
  providers?: readonly string[];
  publishLinks?: readonly unknown[];
}) {
  const { t } = useI18n();
  const retryMutation = useRetrySlotMutation();
  const failed = status === 'failed';
  const expired = status === 'expired';
  const partial = status === 'published' && retry !== null;
  const canEdit = failed || expired;
  const headline = failureHeadline(status);
  const failures = visibleFailures(providerFailures, userNotices);
  const late = providerFailures === undefined ? [] : providerFailures.filter((failure) => failure.code === 'published_late');
  const allFailures = providerFailures === undefined ? [] : providerFailures;
  const detailLines = allFailures.flatMap((failure) =>
    failure.detail === undefined || failure.detail === '' ? [] : [`${providerLabel(failure.provider)}: ${failure.detail}`],
  );
  const detailText = [typeof error === 'string' && error.length > 0 ? error : '', ...detailLines]
    .filter((line) => line !== '')
    .join('\n\n');
  const hasError = detailText !== '';
  const needsFieldFix =
    failed &&
    markedFailureField(
      {
        id: slotId,
        status,
        error: error ?? null,
        retry,
        title: title ?? null,
        description: description ?? null,
        firstComment: firstComment ?? null,
      },
      providers,
    ) !== null;
  const showDirectRetry = retry === 'available' && (partial || (failed && !needsFieldFix));
  const noLegAttempted =
    failed && failures.length === 0 && (userNotices === undefined || userNotices.length === 0) && publishLinks.length === 0;
  const intendedNetworks = providers.map((provider) => providerLabel(provider)).join(', ');

  return (
    <>
      {late.map((failure) => (
        <p
          key={`${failure.provider}:${failure.accountId}:published_late`}
          className="mt-4 text-sm text-ink-soft"
          role="status"
          data-testid="published-late"
        >
          {failureCopy(t, failure)}
        </p>
      ))}
      {failures.map((failure) => (
        <InlineFieldError
          key={`${failure.provider}:${failure.accountId}:${failure.code}`}
          data-testid="provider-failure"
          message={failureCopy(t, failure)}
        />
      ))}
      {status === 'publishing' && retry === 'available' && (
        <RetrySlotButton
          testId="detail-retry-now"
          className="mt-3"
          pending={retryMutation.isPending}
          onClick={() => retryMutation.mutate(slotId)}
        />
      )}
      {status === 'publishing' && retry === 'available' && (
        <RetrySlotError show={retryMutation.isError} />
      )}
      {detailLines.length > 0 && !failed && !expired && !partial && (
        <FailureDetails text={detailLines.join('\n\n')} />
      )}
      {(failed || expired || partial) && (
        <div
          data-post-failure
          className="rounded-xl border border-destructive/30 bg-destructive-soft/40 p-4"
        >
          <p className="flex items-start gap-2 text-sm leading-snug font-semibold text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{t(headline)}</span>
          </p>
          {noLegAttempted && retry === 'media_expired' && (
            <p data-testid="detail-failure-media-missing" className="mt-2 text-sm text-ink-soft">
              {t('posts.failureMediaMissing')}
            </p>
          )}
          {noLegAttempted && intendedNetworks !== '' && (
            <p data-testid="detail-failure-networks" className="mt-2 text-sm text-ink-soft">
              {t('posts.failureNoNetworkAttempted', { networks: intendedNetworks })}
            </p>
          )}
          {retry === 'available' ? (
            <>
              <p className="mt-2 text-xs text-ink-soft">{t('posts.retryKeptHint', { days: FAILED_MEDIA_RETENTION_DAYS })}</p>
              {hasError && <FailureDetails text={detailText} />}
              {(showDirectRetry || canEdit) && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {showDirectRetry && (
                    <RetrySlotButton
                      testId="detail-retry"
                      className="min-h-0"
                      pending={retryMutation.isPending}
                      onClick={() => retryMutation.mutate(slotId)}
                    />
                  )}
                  {canEdit && <EditPostButton secondary={showDirectRetry} />}
                </div>
              )}
              {showDirectRetry && <RetrySlotError show={retryMutation.isError} />}
            </>
          ) : (
            <>
              {retry === 'media_expired' && (
                <>
                  {!noLegAttempted && (
                    <p data-testid="detail-retry-expired" className="mt-2 text-xs text-ink-soft">
                      {t('posts.retryMediaExpired')}
                    </p>
                  )}
                  <p className="mt-2 text-xs text-ink-soft">{t('posts.replaceMediaHint')}</p>
                </>
              )}
              {hasError && <FailureDetails text={detailText} />}
              {retry === 'media_expired' && <ReplaceMediaControl slotId={slotId} />}
              <div className="mt-4 flex flex-wrap gap-2">
                {canEdit && <EditPostButton secondary />}
                <Button asChild size="sm" variant="outline" className="min-h-0">
                  <Link href={NEW_POST_HREF}>
                    <CalendarPlus className="size-4" aria-hidden />
                    {t('posts.cardScheduleAgain')}
                  </Link>
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      <PublishAccountNotices userNotices={userNotices} />
    </>
  );
}
