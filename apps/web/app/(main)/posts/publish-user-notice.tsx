'use client';

import { useI18n } from '@/lib/i18n/provider';
import { providerLabel, type PublishUserNotice } from '@/lib/publish-user-notice';
import { MAX_PUBLISH_ATTEMPTS } from '@/lib/publisher/constants';
import { InlineFieldError } from '@/components/ui/form-field';

export function PublishAccountNotices({
  userNotices,
  compact = false,
}: {
  userNotices?: readonly PublishUserNotice[];
  compact?: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      {(userNotices ?? []).map((notice) => (
        <InlineFieldError
          key={`${notice.provider}:${notice.accountId}:${notice.code}`}
          className={compact ? 'mt-2' : 'mt-6'}
          message={noticeText(t, notice)}
        />
      ))}
    </>
  );
}

export function noticeText(
  t: (
    key:
      | 'posts.userNoticeEmail'
      | 'posts.userNoticeSiteUrl'
      | 'posts.userNoticeReconnect'
      | 'posts.userNoticeUnknown'
      | 'posts.failureRetriesExhausted'
      | 'posts.failureUnknown'
      | 'posts.failureSuspended'
      | 'posts.failureScopes'
      | 'posts.failurePermissionDenied'
      | 'posts.failureProviderUnavailable'
      | 'posts.failureProviderUnavailableGeneric'
      | 'posts.failurePlanRequired'
      | 'posts.failureAppTrial'
      | 'posts.failurePublicationPermission'
      | 'posts.failurePublicationNotFound',
    vars: { provider: string; attempts?: number },
  ) => string,
  notice: PublishUserNotice,
): string {
  const provider = providerLabel(notice.provider);
  if (notice.code === 'account_suspended') return t('posts.failureSuspended', { provider });
  if (notice.code === 'insufficient_scopes') return t('posts.failureScopes', { provider });
  if (notice.code === 'permission_denied') return t('posts.failurePermissionDenied', { provider });
  if (notice.code === 'provider_unavailable') {
    return notice.provider === 'wordpress'
      ? t('posts.failureProviderUnavailable', { provider })
      : t('posts.failureProviderUnavailableGeneric', { provider });
  }
  if (notice.code === 'provider_plan_required') return t('posts.failurePlanRequired', { provider });
  if (notice.code === 'provider_app_trial') return t('posts.failureAppTrial', { provider });
  if (notice.code === 'publication_permission_denied') return t('posts.failurePublicationPermission', { provider });
  if (notice.code === 'publication_not_found') return t('posts.failurePublicationNotFound', { provider });
  if (notice.code === 'email_not_verified') return t('posts.userNoticeEmail', { provider });
  if (notice.code === 'invalid_site_url') return t('posts.userNoticeSiteUrl', { provider });
  if (notice.code === 'token_expired' || notice.code === 'token_missing' || notice.code === 'disconnected') {
    return t('posts.userNoticeReconnect', { provider });
  }
  if (notice.code === 'publish_unknown') return t('posts.userNoticeUnknown', { provider });
  if (notice.code === 'retries_exhausted') {
    return t('posts.failureRetriesExhausted', { provider, attempts: MAX_PUBLISH_ATTEMPTS });
  }
  return t('posts.failureUnknown', { provider });
}
