'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Check, ExternalLink, MessageCircle } from 'lucide-react';
import { useCommentNoticesQuery, useCommentSeenMutation, type CommentNotice } from '@/lib/api-comment-notices';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { ProviderIcon } from '@/components/provider-icon';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { InlineFieldError } from '@/components/ui/form-field';

const PREVIEW = 5;

function NoticeRow({ notice, failed, onSeen }: { notice: CommentNotice; failed: boolean; onSeen: () => void }) {
  const { t } = useI18n();
  return (
    <li data-testid="comment-notice" className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <h3 className="line-clamp-2 text-base leading-snug font-medium text-ink">
          <Link href={`/posts/${notice.postId}`} className="inline min-h-0 hover:underline">{notice.title ?? t('posts.unknownTitle')}</Link>
        </h3>
        <p className="mt-1.5 flex items-center gap-2 text-sm text-muted-text [&_svg]:size-4">
          <ProviderIcon provider={notice.provider} />
          {notice.count === 1 ? t('home.commentsHeadlineOne') : t('home.commentsHeadlineMany', { count: notice.count })}
        </p>
        {failed && <InlineFieldError message={t('home.commentsSeenError')} />}
      </div>
      <div className="flex shrink-0 gap-2">
        {notice.url !== null && (
          <Button asChild size="sm">
            <a href={notice.url} target="_blank" rel="noopener noreferrer" onClick={onSeen}>
              <ExternalLink aria-hidden />
              {t('home.commentsOpen', { network: PROVIDER_LABELS[notice.provider] })}
            </a>
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={onSeen}>
          <Check aria-hidden />
          {t('home.commentsSeen')}
        </Button>
      </div>
    </li>
  );
}

export function CommentNoticesSection() {
  const { t } = useI18n();
  const notices = useCommentNoticesQuery().data;
  const seen = useCommentSeenMutation();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  if (notices === undefined || notices.length === 0) return null;
  const total = notices.reduce((sum, notice) => sum + notice.count, 0);
  const shown = expanded ? notices : notices.slice(0, PREVIEW);
  const hidden = notices.length - shown.length;
  const headline = total === 1 ? t('home.commentsHeadlineOne') : t('home.commentsHeadlineMany', { count: total });
  return (
    <Card as="section" variant="clipped" padding="none" aria-label={headline} data-testid="home-comments" className="mt-6">
      <div className="flex items-center gap-3 py-2 pr-2 pl-4 text-ink">
        <MessageCircle aria-hidden className="size-5 shrink-0" />
        <h2 className="min-w-0 flex-1 text-base leading-snug font-semibold">{headline}</h2>
        <Button type="button" variant="outline" className="shrink-0" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('home.commentsHide') : t('home.commentsShow')}
        </Button>
      </div>
      {open && (
        <div className="border-t border-hairline p-4 sm:px-5">
          <ul className="divide-y divide-hairline">
            {shown.map((notice) => (
              <NoticeRow
                key={notice.id}
                notice={notice}
                failed={seen.isError && seen.variables === notice.id}
                onSeen={() => seen.mutate(notice.id)}
              />
            ))}
          </ul>
          {hidden > 0 && (
            <Button type="button" variant="ghost" size="sm" className="mt-4 text-ink hover:bg-sunken" onClick={() => setExpanded(true)}>
              {t('home.showMore', { count: hidden })}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
