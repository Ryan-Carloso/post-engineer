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
import { NEW_POST_HREF } from '../day-section';
import { PublishAccountNotices } from '../publish-user-notice';
import { markedFailureField } from './post-editor';

type SlotRetry = 'available' | 'media_expired' | null;

const EMPTY_PROVIDERS: readonly string[] = [];


const EditPostButton = () => {
  const { t } = useI18n();

  const handleClick = (): void => {
    document.dispatchEvent(new CustomEvent('post:edit-request'));
  };

  return (
    <Button type="button" size="sm" className="mt-3" data-testid="detail-edit-post" onClick={handleClick}>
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

export function failureCopy(
  t: (key: 'posts.failureUploadLimit' | 'posts.failureUploadLimitDone' | 'posts.failureContentRejected' | 'posts.failureRejected' | 'posts.failureRetriesExhausted' | 'posts.failureUnknown' | 'posts.publishedLate' | 'posts.failureAccessLapsedRemoved' | 'posts.failureAccessLapsedKept' | 'posts.failureSuspended' | 'posts.failureScopes' | 'posts.failurePermissionDenied' | 'posts.failureProviderUnavailable' | 'posts.failureProviderUnavailableGeneric' | 'posts.failureRetryAt' | 'posts.failurePlanRequired' | 'posts.failurePublicationPermission' | 'posts.failurePublicationNotFound', vars?: Record<string, string | number>) => string,
  failure: PublishProviderFailure,
): string {
  const provider = providerLabel(failure.provider);
  const retryLine = failure.nextRetryAt === undefined ? '' : ` ${t('posts.failureRetryAt', { retryAt: failure.nextRetryAt })}`;
  if (failure.code === 'published_late') return t('posts.publishedLate', { provider });
  if (failure.code === 'upload_limit') {
    const finished = failure.status !== 'retrying';
    return `${t(finished ? 'posts.failureUploadLimitDone' : 'posts.failureUploadLimit', { provider })}${retryLine}`;
  }
  if (failure.code === 'content_rejected') return t('posts.failureContentRejected', { provider });
  if (failure.code === 'retries_exhausted') return `${t('posts.failureRetriesExhausted', { provider, attempts: MAX_PUBLISH_ATTEMPTS })}${retryLine}`;
  if (failure.code === 'publish_rejected') return t('posts.failureRejected', { provider });
  if (failure.code === 'account_suspended') return t('posts.failureSuspended', { provider });
  if (failure.code === 'insufficient_scopes') return t('posts.failureScopes', { provider });
  if (failure.code === 'permission_denied') return t('posts.failurePermissionDenied', { provider });
  if (failure.code === 'provider_unavailable') return t(providerUnavailableKey(failure.provider), { provider });
  if (failure.code === 'provider_plan_required') return t('posts.failurePlanRequired', { provider });
  if (failure.code === 'publication_permission_denied') return t('posts.failurePublicationPermission', { provider });
  if (failure.code === 'publication_not_found') return t('posts.failurePublicationNotFound', { provider });
  if (failure.code === 'access_lapsed_removed') return t('posts.failureAccessLapsedRemoved', { provider });
  if (failure.code === 'access_lapsed_kept') return t('posts.failureAccessLapsedKept', { provider });
  return t('posts.failureUnknown', { provider });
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
    failure.detail === undefined || failure.detail === '' ? [] : [failure.detail],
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
        <Button
          type="button"
          size="sm"
          className="mt-3"
          data-testid="detail-retry-now"
          onClick={() => retryMutation.mutate(slotId)}
          disabled={retryMutation.isPending}
        >
          <RotateCcw className="size-4" aria-hidden />
          {t('posts.retryButton')}
        </Button>
      )}
      {status === 'publishing' && retry === 'available' && retryMutation.isError && (
        <InlineFieldError message={t('posts.retryError')} />
      )}
      {detailLines.length > 0 && !failed && !expired && !partial && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-semibold text-destructive underline-offset-4 hover:underline">
            {t('posts.cardDetails')}
          </summary>
          <p className="mt-2 font-mono text-xs leading-relaxed wrap-break-word whitespace-pre-wrap text-ink-soft">
            {detailLines.join('\n\n')}
          </p>
        </details>
      )}
      {(failed || expired || partial) && (
        <div
          data-post-failure
          className="mt-4"
        >
          <p className="flex items-start gap-2 text-sm leading-snug font-semibold text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{t(headline)}</span>
          </p>
          {canEdit && <EditPostButton />}
          {hasError && (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs font-semibold text-destructive underline-offset-4 hover:underline">
                {t('posts.cardDetails')}
              </summary>
              <p className="mt-2 font-mono text-xs leading-relaxed wrap-break-word whitespace-pre-wrap text-ink-soft">
                {detailText}
              </p>
            </details>
          )}
          {retry === 'available' ? (
            <>
              <p className="mt-2 text-xs text-ink-soft">{t('posts.retryKeptHint', { days: FAILED_MEDIA_RETENTION_DAYS })}</p>
              {showDirectRetry && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    className="mt-3"
                    data-testid="detail-retry"
                    onClick={() => retryMutation.mutate(slotId)}
                    disabled={retryMutation.isPending}
                  >
                    <RotateCcw className="size-4" aria-hidden />
                    {t('posts.retryButton')}
                  </Button>
                  {retryMutation.isError && (
                    <InlineFieldError message={t('posts.retryError')} />
                  )}
                </>
              )}
            </>
          ) : (
            <>
              {retry === 'media_expired' && (
                <>
                  <p data-testid="detail-retry-expired" className="mt-2 text-xs text-ink-soft">
                    {t('posts.retryMediaExpired')}
                  </p>
                  <p className="mt-2 text-xs text-ink-soft">{t('posts.replaceMediaHint')}</p>
                  <ReplaceMediaControl slotId={slotId} />
                </>
              )}
              <Button asChild size="sm" variant="outline" className="mt-3">
                <Link href={NEW_POST_HREF}>
                  <CalendarPlus className="size-4" aria-hidden />
                  {t('posts.cardScheduleAgain')}
                </Link>
              </Button>
            </>
          )}
        </div>
      )}
      <PublishAccountNotices userNotices={userNotices} />
    </>
  );
}
