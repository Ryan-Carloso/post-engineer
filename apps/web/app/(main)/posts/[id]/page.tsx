'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { RETRY_SLOT_MUTATION_KEY } from '@/lib/api-approval';
import Image from 'next/image';
import { ArrowLeft, Play } from 'lucide-react';
import {
  usePostDetailQuery,
  useUpdateSlotMutation,
  useDeleteSlotMutation,
  type SlotDetailPayload,
  type PostDetail,
} from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { ScheduleSection } from './schedule-section';
import { PostAccountsSection } from './post-accounts-section';
import { SlotImagePreview } from './slot-image-preview';
import { PublishedEmbed } from './published-embed';
import { MediaUnavailable } from './media-unavailable';
import { YoutubeThumbnail } from './youtube-thumbnail';
import { ScriptSection } from './script-section';
import { PostMetricsSection } from './post-metrics-section';
import { RescheduleSection } from './reschedule-section';
import { PromptSection } from './prompt-section';
import type { PostPromptFacts } from '@/lib/slot-detail';
import { usePostAccountCards, type AccountCardData } from './account-cards';
import type { PublishLink } from '@/lib/publish-links';
import { scheduleAccountIds } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { useCopyText } from '@/lib/use-copy-text';
import { Button } from '@/components/ui/button';
import { STATUS_KEY, slotDisplayStatus } from '../status';
import { useAccessQuery } from '@/lib/access-query';
import { PostFailureNotice } from './post-failure-notice';
import { FirstCommentSection } from './first-comment-section';
import { ApprovalSection } from './approval-section';
import { DescriptionSection } from './description-section';
import { resolvePublishEmbed, youtubeThumbnailUrl } from '@/lib/publish-embed';

export default function PostDetailPage() {
  const { t, locale } = useI18n();
  const params = useParams();
  const id = typeof params.id === 'string' ? params.id : '';

  const postQuery = usePostDetailQuery(id);
  const accessQuery = useAccessQuery();
  const hasAccess = accessQuery.data?.active ?? true;
  const accountOptions = usePostAccountCards();

  const post: PostDetail | null = postQuery.data ?? null;
  const slotDetail = post;
  const isLoading = postQuery.isLoading;

  const accounts: AccountCardData[] = useMemo(() => {
    if (!slotDetail) return [];
    const ids = new Set(scheduleAccountIds(slotDetail.schedule));
    return accountOptions.filter((account) => ids.has(account.id));
  }, [slotDetail, accountOptions]);

  const slot = slotDetail?.slot ?? null;
  const personaMissing =
    slotDetail !== null && slotDetail !== undefined && slotDetail.schedule.personaId === null;
  const personaName = slotDetail?.persona?.name
    ?? (personaMissing ? t('posts.noPersona') : t('posts.personaFallback'));

  if (isLoading) return <DetailSkeleton />;

  const loadError = postQuery.isError
    ? (postQuery.error instanceof Error ? postQuery.error.message : null)
    : null;
  if (loadError) {
    return <DetailNotFound message={t('posts.detailLoadError')} />;
  }
  if (!post) return <DetailNotFound />;

  return (
    <div className="mx-auto max-w-6xl">
      <DetailHeader
        title={personaName}
        canEdit={slot?.status === 'ready' || slot?.status === 'failed' || slot?.status === 'expired'}
        statusLabel={t(STATUS_KEY[slotDisplayStatus(slot?.status ?? 'ready', hasAccess)] ?? 'posts.statusReady')}
        statusStyle={SOLID_STATUS_STYLE[slotDisplayStatus(slot?.status ?? 'ready', hasAccess)] ?? SOLID_STATUS_STYLE.ready}
        statusDetail={slot?.publishedAt ? `${t('posts.publishedAtLabel')} ${new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(slot.publishedAt))}` : null}
      />
      {slot && slotDetail && (
        <ApprovalSection slot={slot} publishMode={slotDetail.schedule.publishMode} />
      )}
      {slot && slotDetail && (
        <SlotDetail
          slot={slot}
          accounts={accounts}
          locale={locale}
          timezone={slotDetail.schedule.timezone}
          publishMode={slotDetail.schedule.publishMode}
          publishLinks={slotDetail.slot.publishLinks ?? []}
          prompt={slotDetail.prompt}
          script={slotDetail.script}
          metrics={slotDetail.metrics}
          dailyMetrics={slotDetail.dailyMetrics}
          providers={slotDetail.schedule.providers}
          personaName={personaName}
          statusLabel={t(STATUS_KEY[slotDisplayStatus(slot.status, hasAccess)] ?? 'posts.statusReady')}
        />
      )}
    </div>
  );
}

const SOLID_STATUS_STYLE: Record<string, string> = {
  ready: 'bg-amber-400 text-black',
  awaiting_approval: 'bg-amber-400 text-black',
  publishing: 'bg-sky-400 text-black',
  published: 'bg-green-500 text-black',
  failed: 'bg-red-500 text-black',
  expired: 'bg-secondary text-muted-foreground',
  paused: 'bg-secondary text-muted-foreground',
  cancelled: 'bg-secondary text-muted-foreground',
};

const DetailHeader = ({
  title,
  canEdit,
  statusLabel,
  statusStyle,
  statusDetail = null,
}: {
  title: string;
  canEdit: boolean;
  statusLabel: string;
  statusStyle: string;
  statusDetail?: string | null;
}) => {
  const { t } = useI18n();
  const handleEdit = (): void => {
    document.dispatchEvent(new CustomEvent('post:edit-request'));
    document.getElementById('post-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const initials = title.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-center gap-3">
        <Link
          href="/posts"
          aria-label={t('posts.back')}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-input bg-card text-primary hover:bg-background"
        >
          <ArrowLeft className="size-4" />
        </Link>
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-full bg-violet-600 text-sm font-bold text-white">
          {initials}
        </span>
        <div>
          <h1 className="text-xl font-bold tracking-[-0.02em] text-primary">{title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={`border-transparent font-bold ${statusStyle}`}>
              {statusLabel}
            </Badge>
            {statusDetail !== null && <span className="text-sm text-muted-foreground">{statusDetail}</span>}
          </div>
        </div>
      </div>
      {canEdit && (
        <Button type="button" size="sm" variant="secondary" className="rounded-full bg-white/10 px-5 text-primary hover:bg-white/15" data-testid="detail-header-edit" onClick={handleEdit}>
          {t('posts.editShort')}
        </Button>
      )}
    </div>
  );
};

export const MediaFacade = ({ src, posterUrl }: { src: string; posterUrl: string | null }) => {
  const { t } = useI18n();
  const [playing, setPlaying] = useState(false);
  if (posterUrl === null || playing) {
    return (
      <div className="mt-4 overflow-hidden rounded-2xl bg-black">
        <video src={src} controls autoPlay={playing} className="mx-auto h-auto max-h-[70vh] w-full" />
      </div>
    );
  }
  return (
    <div className="relative mt-4 overflow-hidden rounded-2xl bg-black">
      <Image
        src={posterUrl}
        alt={t('posts.youtubeThumbnailTitle')}
        width={1280}
        height={720}
        unoptimized
        className="aspect-video w-full object-cover opacity-90"
      />
      <button
        type="button"
        aria-label={t('posts.playVideo')}
        onClick={() => setPlaying(true)}
        className="absolute inset-0 flex items-center justify-center"
      >
        <span className="flex size-16 items-center justify-center rounded-full bg-black/65 text-white">
          <Play className="size-7 fill-current" aria-hidden />
        </span>
      </button>
    </div>
  );
};

export const PostIdSection = ({ postId }: { postId: string }) => {
  const { t } = useI18n();
  const { copied, copy } = useCopyText();

  return (
    <section aria-label={t('posts.postIdLabel')} className="mt-6">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('posts.postIdLabel')}</p>
      <div className="mt-2 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-xl border border-input bg-secondary px-3 py-2 font-mono text-sm text-primary">
          {postId}
        </code>
        <button
          type="button"
          onClick={() => copy(postId)}
          aria-label={t('posts.copyPostId')}
          className="shrink-0 rounded-xl border border-input bg-card px-3 py-2 text-sm font-semibold text-primary hover:bg-background"
        >
          {copied ? t('posts.copied') : t('posts.copy')}
        </button>
      </div>
    </section>
  );
};


function slotMediaNode(slot: SlotDetailPayload['slot'], publishLinks: PublishLink[]): React.JSX.Element {
  const posterUrl = slot.customThumbnailUrl ?? youtubeThumbnailUrl(publishLinks);
  const published = slot.status === 'published';
  if (!published && slot.media !== null && slot.media !== undefined) {
    if (slot.media.url === null) return <MediaUnavailable posterUrl={slot.customThumbnailUrl} />;
    if (slot.media.kind === 'image') return <SlotImagePreview src={slot.media.url} />;
    return <MediaFacade src={slot.media.url} posterUrl={posterUrl} />;
  }
  if (resolvePublishEmbed(publishLinks) !== null) {
    return <PublishedEmbed links={publishLinks} thumbnailUrl={slot.customThumbnailUrl} />;
  }
  if (slot.customThumbnailUrl !== null) {
    return <YoutubeThumbnail customThumbnailUrl={slot.customThumbnailUrl} links={publishLinks} />;
  }
  return <PublishedEmbed links={publishLinks} thumbnailUrl={slot.customThumbnailUrl} />;
}

const EMPTY_DAILY_METRICS: SlotDetailPayload['dailyMetrics'] = [];
const EMPTY_PROVIDERS: readonly string[] = [];

export const SlotDetail = ({
  slot,
  accounts,
  locale,
  timezone,
  publishMode,
  publishLinks,
  prompt,
  script,
  metrics,
  dailyMetrics = EMPTY_DAILY_METRICS,
  providers = EMPTY_PROVIDERS,
  personaName = '',
  statusLabel = '',
}: {
  slot: SlotDetailPayload['slot'];
  accounts: AccountCardData[];
  locale: 'pt' | 'en';
  timezone: string;
  publishMode: SlotDetailPayload['schedule']['publishMode'];
  publishLinks: PublishLink[];
  prompt: PostPromptFacts | null;
  script: SlotDetailPayload['script'];
  metrics: SlotDetailPayload['metrics'];
  dailyMetrics?: SlotDetailPayload['dailyMetrics'];
  providers?: readonly string[];
  personaName?: string;
  statusLabel?: string;
}) => {
  const { t } = useI18n();
  const router = useRouter();
  const updateTitle = useUpdateSlotMutation();
  const deleteSlot = useDeleteSlotMutation();
  const [editing, setEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(slot.title ?? '');
  const [armed, setArmed] = useState(false);
  const retrying = useIsMutating({ mutationKey: RETRY_SLOT_MUTATION_KEY }) > 0;

  useEffect(() => {
    const openEditor = (): void => setEditing(true);
    document.addEventListener('post:edit-request', openEditor);
    return () => document.removeEventListener('post:edit-request', openEditor);
  }, []);

  const canEdit =
    slot.status === 'ready' || slot.status === 'failed' || slot.status === 'expired';
  const canDelete =
    slot.status === 'ready' || slot.status === 'failed' || slot.status === 'expired' || slot.status === 'awaiting_approval';
  const mutationError =
    (updateTitle.isError ? updateTitle.error?.message : null) ??
    (deleteSlot.isError ? deleteSlot.error?.message : null);

  const handleSave = (): void => {
    updateTitle.mutate(
      { slotId: slot.id, title: titleDraft },
      { onSuccess: () => setEditing(false) },
    );
  };

  const handleDelete = (): void => {
    if (!armed) {
      setArmed(true);
      return;
    }
    deleteSlot.mutate(slot.id, { onSuccess: () => router.push('/posts') });
  };

  const mediaNode = slotMediaNode(slot, publishLinks);
  const failureNode = (
    <PostFailureNotice slotId={slot.id} status={slot.status} error={slot.error} retry={slot.retry} userNotices={slot.userNotices} />
  );
  const descriptionNode = <DescriptionSection description={slot.description} slotId={slot.id} canEdit={canEdit} />;
  const firstCommentNode = (
    <FirstCommentSection slotId={slot.id} firstComment={slot.firstComment} warnings={slot.commentWarnings} canEdit={canEdit} providers={providers} />
  );
  const metricsNode = slot.status === 'published'
    ? <PostMetricsSection windows={metrics} accounts={accounts} publishedAt={slot.publishedAt} daily={dailyMetrics} />
    : (
      <section aria-label={t('posts.metricsTitle')}>
        <p className="text-xs font-semibold text-muted-foreground">{t('posts.metricsTitle')}</p>
        <div className="mt-3 grid grid-cols-3 gap-1" aria-hidden>
          {['1D', '7D', '28D'].map((label) => (
            <span key={label} className={`rounded-full py-1.5 text-center text-xs font-bold ${label === '7D' ? 'bg-sky-400 text-black' : 'bg-secondary text-primary'}`}>{label}</span>
          ))}
        </div>
        <p className="py-8 text-center text-sm text-muted-foreground">{t('posts.metricsNotPublished')}</p>
        <div className="border-t border-line pt-2 text-center text-xs tracking-[0.9em] text-muted-foreground" aria-hidden>S T Q Q S S D</div>
      </section>
    );
  const actionsNode = publishLinks.length > 0 ? (
    <section aria-label={t('posts.actionsLabel')}>
      <p className="text-xs font-semibold text-muted-foreground">{t('posts.actionsLabel')}</p>
      <div className="mt-3 grid gap-2">
        {publishLinks.map((link) => (
          <a key={`${link.provider}:${link.url}`} href={link.url} target="_blank" rel="noopener noreferrer" className="rounded-full bg-secondary px-4 py-2.5 text-center text-sm font-bold text-primary hover:bg-sunken">
            {t('posts.openOnProvider', { provider: link.provider === 'youtube' ? 'YouTube' : link.provider })}
          </a>
        ))}
      </div>
    </section>
  ) : null;
  const scheduleNode = <ScheduleSection slot={slot} timezone={timezone} publishMode={publishMode} locale={locale} />;
  const rescheduleNode = <RescheduleSection slot={slot} timezone={timezone} publishMode={publishMode} />;
  const accountsNode = <PostAccountsSection accounts={accounts} publishLinks={publishLinks} />;
  const technicalNode = (
    <details className="mt-6">
      <summary className="cursor-pointer text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('posts.technicalTitle')}</summary>
      <PostIdSection postId={slot.id} />
    </details>
  );
  const captionNode = (
    <div className="mt-6" id="post-editor">
      <p className="sr-only">{t('posts.titleLabel')}</p>
      {editing ? (
        <div className="mt-2">
          <label className="sr-only" htmlFor="slot-title">{t('posts.titleLabel')}</label>
          <textarea
            id="slot-title"
            value={titleDraft}
            onChange={(event) => setTitleDraft(event.target.value)}
            rows={3}
            className="w-full rounded-xl border border-input px-3 py-2 text-sm text-primary focus:border-primary focus:outline-none"
          />
          <div className="mt-2 flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={handleSave}
              disabled={updateTitle.isPending || titleDraft.trim() === ''}
            >
              {t('posts.save')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => { setEditing(false); setTitleDraft(slot.title ?? ''); }}
              disabled={updateTitle.isPending}
            >
              {t('posts.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <h2 className="text-2xl font-bold leading-tight tracking-[-0.02em] text-primary">
          {slot.title ?? t('posts.unknownTitle')}
        </h2>
      )}
    </div>
  );

  const scriptNode = <ScriptSection script={script} />;
  const promptNode = <PromptSection prompt={prompt} />;
  const detailsNode = (
    <section aria-label={t('posts.detailsCardTitle')}>
      <p className="text-xs font-semibold text-muted-foreground">{t('posts.detailsCardTitle')}</p>
      <dl className="mt-3 space-y-3 text-sm">
        <div className="flex items-center justify-between gap-3"><dt className="text-muted-foreground">{t('posts.personaRow')}</dt><dd className="font-bold text-primary">{personaName}</dd></div>
        <div className="flex items-center justify-between gap-3"><dt className="text-muted-foreground">{t('posts.stateRow')}</dt><dd className="font-bold text-primary">{statusLabel}</dd></div>
      </dl>
      {scheduleNode}
      {rescheduleNode}
      {scriptNode}
      {promptNode}
      {technicalNode}
    </section>
  );
  return (
    <section aria-label={t('posts.detailsTitle')} className="mt-6">
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0" data-testid="detail-main-column">
          {mediaNode}
          {failureNode}
          {captionNode}
          {descriptionNode}
          {firstCommentNode}
        </div>
        <aside className="min-w-0 space-y-4" data-testid="detail-rail">
          <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">{accountsNode}</div>
          <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">{metricsNode}</div>
          {actionsNode !== null && (
            <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">{actionsNode}</div>
          )}
          <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">{detailsNode}</div>
        </aside>
      </div>

      {mutationError && (
        <p className="mt-6 rounded-xl bg-destructive-soft p-3 text-sm text-destructive" role="alert">
          {mutationError}
        </p>
      )}

      {(canEdit || canDelete) && (
        <div className="mt-8 flex flex-wrap items-center gap-2 border-t border-line pt-6">
          {canEdit && !editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              disabled={deleteSlot.isPending}
              className="rounded-xl border border-input px-4 py-2 text-sm font-semibold text-primary hover:bg-background"
            >
              {t('posts.editTitle')}
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleteSlot.isPending || updateTitle.isPending || retrying}
              className={`rounded-xl px-4 py-2 text-sm font-semibold text-destructive-foreground disabled:opacity-50 ${
                armed ? 'bg-destructive-hover' : 'bg-destructive hover:bg-destructive-hover'
              }`}
            >
              {armed ? t('posts.deleteConfirm') : t('posts.delete')}
            </button>
          )}
        </div>
      )}
    </section>
  );
};

const DetailNotFound = ({ message }: { message?: string }) => {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-3xl py-16 text-center">
      <p className="text-sm font-semibold text-primary">{message ?? t('posts.notFound')}</p>
      <Button asChild size="sm" className="mt-4">
        <Link href="/posts">{t('posts.back')}</Link>
      </Button>
    </div>
  );
};

const DetailSkeleton = () => (
  <div className="mx-auto max-w-6xl animate-pulse" data-testid="detail-skeleton">
    <div className="flex items-center gap-3">
      <div className="size-12 rounded-full bg-sunken" />
      <div>
        <div className="h-6 w-48 rounded-lg bg-sunken" />
        <div className="mt-2 h-5 w-24 rounded-full bg-sunken" />
      </div>
    </div>
    <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div>
        <div className="aspect-video w-full rounded-2xl bg-sunken" />
        <div className="mt-6 h-8 w-3/4 rounded bg-sunken" />
        <div className="mt-4 h-4 w-full rounded bg-sunken" />
        <div className="mt-3 h-4 w-1/2 rounded bg-sunken" />
        <div className="mt-6 h-24 w-full rounded-2xl bg-sunken" />
      </div>
      <div className="space-y-4">
        <div className="h-32 rounded-2xl bg-sunken" />
        <div className="h-64 rounded-2xl bg-sunken" />
        <div className="h-40 rounded-2xl bg-sunken" />
      </div>
    </div>
  </div>
);
