'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Bell, Check, ExternalLink } from 'lucide-react';
import type { ScheduledSlot } from '@/lib/api';
import { useCommentNoticesQuery, useCommentSeenMutation, type CommentNotice } from '@/lib/api-comment-notices';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ProviderIcon } from '@/components/provider-icon';
import { useMuteAttentionMutation } from '@/lib/api-attention-mute';
import type { AttentionCause, AttentionMute } from '@/lib/attention-mutes';
import { useI18n } from '@/lib/i18n/provider';
import { useScheduleRangeQuery } from '@/lib/schedule-range';
import { AttentionGroup } from './attention-group';
import { MutedAlerts } from './muted-alerts';
import { usePostJoins, type PostJoins } from './post-joins';
import { attentionKind, attentionSlots, homeRange } from './home-days';

const NO_NOTICES: CommentNotice[] = [];
const NO_MUTES: AttentionMute[] = [];

function NoticeRow({ notice, failed, onSeen }: { notice: CommentNotice; failed: boolean; onSeen: () => void }) {
  const { t } = useI18n();
  return (
    <li data-testid="comment-notice" className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <h3 className="line-clamp-2 text-base leading-snug font-medium text-ink">
          <Link href={`/posts/${notice.postId}`} className="inline min-h-0 hover:underline">{notice.title ?? t('posts.unknownTitle')}</Link>
        </h3>
        <p className="mt-1.5 flex items-center gap-2 text-sm text-muted-text [&_svg]:size-4">
          <ProviderIcon provider={notice.provider} />
          {notice.count === 1 ? t('home.commentsHeadlineOne') : t('home.commentsHeadlineMany', { count: notice.count })}
        </p>
        {failed && <InlineFieldError message={t('home.commentsSeenError')} />}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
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

interface NotificationsBellProps {
  slots: ScheduledSlot[];
  joins: PostJoins;
  notices: CommentNotice[];
  mutes?: readonly AttentionMute[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function NotificationsBell({ slots, joins, notices, mutes = NO_MUTES, open, onOpenChange }: NotificationsBellProps) {
  const { t } = useI18n();
  const mute = useMuteAttentionMutation();
  const seen = useCommentSeenMutation();
  const failedMute = mute.isError ? mute.variables : null;
  const needsUser = slots.filter((slot) => attentionKind(slot) === 'needsUser');
  const retrying = slots.filter((slot) => attentionKind(slot) === 'retrying');
  const badgeCount = needsUser.length + notices.length;
  const group = { joins, failedMute, onMute: (cause: AttentionCause) => mute.mutate({ cause, muted: true }) };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('home.notifications')}
          data-testid="notifications-trigger"
          className="relative size-10 shrink-0 rounded-full hover:bg-sunken"
        >
          <Bell aria-hidden className="size-5" />
          {badgeCount > 0 && (
            <span
              data-testid="notifications-badge"
              className="absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-xs font-semibold text-white tabular-nums"
            >
              {badgeCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={8} className="w-96 rounded-2xl p-0" data-testid="notifications-panel" aria-label={t('home.notifications')}>
        <div className="flex items-center gap-3 border-b border-hairline px-4 py-3">
          <h2 className="min-w-0 flex-1 text-base font-semibold text-ink">{t('home.notifications')}</h2>
        </div>
        <div className="max-h-[60vh] overflow-y-auto px-4 py-2">
          {slots.length + notices.length === 0 ? (
            <p className="py-6 text-sm text-muted-text">{t('home.notificationsEmpty')}</p>
          ) : (
            <>
              <AttentionGroup kind="needsUser" slots={needsUser} {...group} />
              <AttentionGroup kind="retrying" slots={retrying} {...group} />
              {notices.length > 0 && (
                <section aria-label={t('home.notificationsComments')} data-testid="notifications-comments" className={slots.length > 0 ? 'border-t border-hairline' : undefined}>
                  <h3 className="pt-4 text-sm font-semibold text-ink">{t('home.notificationsComments')}</h3>
                  <ul className="divide-y divide-hairline">
                    {notices.map((notice) => (
                      <NoticeRow
                        key={notice.id}
                        notice={notice}
                        failed={seen.isError && seen.variables === notice.id}
                        onSeen={() => seen.mutate(notice.id)}
                      />
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
          <MutedAlerts
            mutes={mutes}
            failed={failedMute}
            onUnmute={({ provider, accountId, code }) => mute.mutate({ cause: { provider, accountId, code }, muted: false })}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function NotificationsPanel() {
  const [open, setOpen] = useState(false);
  const joins = usePostJoins(open);
  const loadedNotices = useCommentNoticesQuery().data;
  const notices = loadedNotices === undefined ? NO_NOTICES : loadedNotices;
  const [now] = useState(() => new Date());
  const range = useMemo(() => homeRange(now), [now]);
  const query = useScheduleRangeQuery(range.key, range.from, range.to, true);
  const slots = query.data?.slots;
  const attention = useMemo(
    () => (slots === undefined ? [] : attentionSlots(slots, now, query.data?.dismissals, query.data?.mutes)),
    [slots, query.data?.dismissals, query.data?.mutes, now],
  );
  return <NotificationsBell slots={attention} joins={joins} notices={notices} mutes={query.data?.mutes} open={open} onOpenChange={setOpen} />;
}
