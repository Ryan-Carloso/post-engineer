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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { useScheduleRangeQuery } from '@/lib/schedule-range';
import { AttentionList, COMPACT_BUTTON, COMPACT_ICON_BUTTON } from './attention-list';
import { RetryingList } from './retrying-list';
import { MutedAlerts } from './muted-alerts';
import { usePostJoins, type PostJoins } from './post-joins';
import { attentionSlots, homeRange, ownerSlot, retryGroups } from './home-days';

const TAB_CLASS = 'h-full flex-1 px-2 text-xs sm:text-sm';
const NO_NOTICES: CommentNotice[] = [];
const NO_MUTES: AttentionMute[] = [];

function NoticeRow({ notice, failed, onSeen }: { notice: CommentNotice; failed: boolean; onSeen: () => void }) {
  const { t } = useI18n();
  return (
    <li data-testid="comment-notice" className="flex min-w-0 items-start gap-3 px-4 py-3">
      <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-lg bg-sunken"><ProviderIcon provider={notice.provider} /></span>
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm font-medium text-ink">
          <Link href={`/posts/${notice.postId}`} className="min-h-0 hover:underline">{notice.title ?? t('posts.unknownTitle')}</Link>
        </h3>
        <p className="mt-0.5 text-xs text-muted-text">{notice.count === 1 ? t('home.commentsHeadlineOne') : t('home.commentsHeadlineMany', { count: notice.count })}</p>
        {notice.url !== null && (
          <Button asChild size="sm" variant="outline" className={`mt-2.5 ${COMPACT_BUTTON}`}>
            <a href={notice.url} target="_blank" rel="noopener noreferrer" onClick={onSeen}>
              {t('home.commentsOpen', { network: PROVIDER_LABELS[notice.provider] })}
              <ExternalLink aria-hidden />
            </a>
          </Button>
        )}
        {failed && <InlineFieldError message={t('home.commentsSeenError')} />}
      </div>
      <Button type="button" size="icon" variant="ghost" aria-label={t('home.commentsSeen')} title={t('home.commentsSeen')} className={COMPACT_ICON_BUTTON} onClick={onSeen}>
        <Check aria-hidden />
      </Button>
    </li>
  );
}

function TabCount({ count, alert = false }: { count: number; alert?: boolean }) {
  if (count === 0) return null;
  return <span className={cn('ml-1.5 tabular-nums', alert ? 'text-destructive' : 'text-muted-text')}>{count}</span>;
}

function EmptyTab({ text }: { text: string }) {
  return <p className="px-4 py-10 text-center text-sm text-muted-text">{text}</p>;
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
  const owned = slots.flatMap((slot) => {
    const needsUser = ownerSlot(slot);
    return needsUser === null ? [] : [needsUser];
  });
  const badgeCount = owned.length + notices.length;
  const retryingCount = retryGroups(slots).reduce((total, group) => total + group.posts.length, 0);
  const listProps = { joins, failedMute, onMute: (cause: AttentionCause) => mute.mutate({ cause, muted: true }) };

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
              className="absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive-solid px-1 text-xs font-semibold text-destructive-foreground tabular-nums"
            >
              {badgeCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={8} className="w-88 overflow-hidden rounded-2xl p-0 sm:w-md" data-testid="notifications-panel" aria-label={t('home.notifications')}>
        <Tabs defaultValue="needsUser">
          <div className="border-b border-hairline px-4 pt-4 pb-3">
            <h2 className="text-base font-semibold text-ink">{t('home.notifications')}</h2>
            <TabsList aria-label={t('home.notifications')} className="mt-3 flex h-9 w-full">
              <TabsTrigger value="needsUser" className={TAB_CLASS}>{t('home.notificationsNeedsUser')}<TabCount count={badgeCount} alert /></TabsTrigger>
              <TabsTrigger value="retrying" className={TAB_CLASS}>{t('home.tabRetrying')}<TabCount count={retryingCount} /></TabsTrigger>
              <TabsTrigger value="muted" className={TAB_CLASS}>{t('home.mutedTitle')}<TabCount count={mutes.length} /></TabsTrigger>
            </TabsList>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            <TabsContent value="needsUser">
              {badgeCount === 0 && <EmptyTab text={t('home.notificationsEmpty')} />}
              <AttentionList slots={owned} {...listProps} />
              {notices.length > 0 && (
                <section aria-label={t('home.notificationsComments')} data-testid="notifications-comments" className={cn(owned.length > 0 && 'border-t border-hairline')}>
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
            </TabsContent>
            <TabsContent value="retrying">
              {retryingCount === 0 && <EmptyTab text={t('home.retryingEmpty')} />}
              <RetryingList slots={slots} {...listProps} />
            </TabsContent>
            <TabsContent value="muted">
              {mutes.length === 0 && <EmptyTab text={t('home.mutedEmpty')} />}
              <MutedAlerts
                mutes={mutes}
                failed={failedMute}
                onUnmute={({ provider, accountId, code }) => mute.mutate({ cause: { provider, accountId, code }, muted: false })}
              />
            </TabsContent>
          </div>
        </Tabs>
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
