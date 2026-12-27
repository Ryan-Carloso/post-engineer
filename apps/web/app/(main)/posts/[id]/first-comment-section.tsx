'use client';

import { TriangleAlert } from 'lucide-react';

import type { FirstCommentWarningCode } from '@/lib/contracts/first-comment';
import type { FirstCommentOutcomeWarning } from '@/lib/first-comment/outcome-warnings';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { providerLabel } from '@/lib/publish-user-notice';
import { DetailSection } from './detail-section';

const WARNING_KEYS: Record<
  FirstCommentWarningCode,
  'posts.commentWarningFailed' | 'posts.commentWarningReconnect' | 'posts.commentWarningUnsupportedChat' | 'posts.commentWarningTooLong'
> = {
  FIRST_COMMENT_FAILED: 'posts.commentWarningFailed',
  FIRST_COMMENT_RECONNECT_REQUIRED: 'posts.commentWarningReconnect',
  FIRST_COMMENT_UNSUPPORTED_CHAT: 'posts.commentWarningUnsupportedChat',
  FIRST_COMMENT_TOO_LONG: 'posts.commentWarningTooLong',
};

const FirstCommentWarnings = ({ warnings }: { warnings: readonly FirstCommentOutcomeWarning[] }) => {
  const { t } = useI18n();
  return (
    <>
      {warnings.map((warning) => (
        <p
          key={`${warning.provider}:${warning.accountId}:${warning.code}`}
          data-first-comment-warning={warning.code}
          className="mt-3 flex items-start gap-2 rounded-xl bg-warning-soft px-3.5 py-2.5 text-sm text-warning"
          role="status"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t(WARNING_KEYS[warning.code], { provider: providerLabel(warning.provider) })}</span>
        </p>
      ))}
    </>
  );
};

export const FirstCommentSection = ({
  firstComment,
  warnings,
}: {
  firstComment: string | null;
  warnings: readonly FirstCommentOutcomeWarning[];
}) => {
  const { t } = useI18n();

  return (
    <DetailSection label={t('posts.firstCommentLabel')}>
      <p className={cn('text-sm leading-relaxed wrap-break-word whitespace-pre-wrap', firstComment === null ? 'text-muted-text' : 'text-ink-soft')}>
        {firstComment ?? t('posts.firstCommentNone')}
      </p>
      <FirstCommentWarnings warnings={warnings} />
    </DetailSection>
  );
};
