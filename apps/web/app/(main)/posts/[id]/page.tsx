'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { RETRY_SLOT_MUTATION_KEY } from '@/lib/api-approval';
import { HttpStatusError } from '@/lib/errors';
import Image from 'next/image';
import { ArrowLeft, Check, Play } from 'lucide-react';
import {
  usePostDetailQuery,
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
import { PostEditor } from './post-editor';
import { RescheduleSection } from './reschedule-section';
import { PromptSection } from './prompt-section';
import type { PostPromptFacts } from '@/lib/slot-detail';
import { usePostAccountCards, type AccountCardData } from './account-cards';
import type { PublishLink } from '@/lib/publish-links';
import { PROVIDER_LABELS, scheduleAccountIds } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { useCopyText } from '@/lib/use-copy-text';
import { Button } from '@/components/ui/button';
import { useAccessQuery } from '@/lib/access-query';
import { PostFailureNotice } from './post-failure-notice';
import { FirstCommentSection } from './first-comment-section';
import { ApprovalSection } from './approval-section';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { DescriptionSection } from './description-section';
import { resolvePublishEmbed, youtubeThumbnailUrl } from '@/lib/publish-embed';
import { DetailSkeleton } from './detail-skeleton';
import { NativeAccountsSection } from './native-accounts-section';
import { SlotDispatchNotice, detailStatusView } from './dispatch-notice';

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
  const previousStatus = useRef<string | null>(null);
  const [celebrating, setCelebrating] = useState(false);
  useEffect(() => {
    const status = slot?.status ?? null;
    const previous = previousStatus.current;
    previousStatus.current = status;
    if (previous === null || previous === 'published' || status !== 'published') return;
    setCelebrating(true);
    const timer = setTimeout(() => setCelebrating(false), 2400);
    return () => clearTimeout(timer);
  }, [slot?.status]);
  const personaMissing =
    slotDetail !== null && slotDetail !== undefined && slotDetail.schedule.personaId === null;
  const personaName = slotDetail?.persona?.name
    ?? (personaMissing ? t('posts.noPersona') : t('posts.personaFallback'));

  if (isLoading) return <BoneyardSkeleton name="post-detail" loading fallback={<DetailSkeleton />} />;

  const loadError = postQuery.isError
    ? (postQuery.error instanceof Error ? postQuery.error.message : null)
    : null;
  if (loadError) {
    return (
      <DetailNotFound
        message={t('posts.detailLoadError')}
        onRetry={() => {
          void postQuery.refetch();
        }}
      />
    );
  }
  if (!post) return <DetailNotFound />;

  const statusView = detailStatusView(slot?.status, slot?.dispatch?.nativeYouTubeAt, slotDetail?.schedule.timezone, hasAccess, locale, t);

  return (
    <BoneyardSkeleton name="post-detail" loading={false} fallback={<DetailSkeleton />}>
      <div className="mx-auto max-w-6xl">
        <DetailHeader
          title={personaName}
          canEdit={slot?.status === 'ready' || slot?.status === 'failed' || slot?.status === 'expired'}
          statusLabel={statusView.label}
          statusStyle={statusView.style}
          celebrating={celebrating}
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
            live={slotDetail.live}
            providers={slotDetail.schedule.providers}
            nativeAccounts={slotDetail.nativeAccounts}
            personaName={personaName}
            statusLabel={statusView.label}
          />
        )}
      </div>
    </BoneyardSkeleton>
  );
}

const DetailHeader = ({
  title,
  canEdit,
  statusLabel,
  statusStyle,
  statusDetail = null,
  celebrating = false,
}: {
  title: string;
  canEdit: boolean;
  statusLabel: string;
  statusStyle: string;
  statusDetail?: string | null;
  celebrating?: boolean;
}) => {
  const { t } = useI18n();
  const handleEdit = (): void => {
    document.dispatchEvent(new CustomEvent('post:edit-request'));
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
            <span className="relative inline-flex">
              <Badge variant="outline" className={`border-transparent font-bold ${statusStyle}`}>
                {statusLabel}
              </Badge>
              {celebrating && <PublishedSuccess />}
            </span>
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


const PublishedSuccess = () => (
  <span
    data-testid="published-success"
    aria-hidden
    className="published-success pointer-events-none absolute inset-0 motion-reduce:animate-none"
  >
    <span className="published-success-ring absolute inset-0 rounded-full border-2 border-green-400" />
    <span className="published-success-check absolute -top-2 -right-2 flex size-5 items-center justify-center rounded-full bg-green-500 text-black shadow">
      <Check className="size-3.5" strokeWidth={3.5} />
    </span>
    {['-left-2 top-0 bg-green-400', 'left-1/4 -top-3 bg-amber-300', 'right-1/4 -top-3 bg-sky-400', '-right-3 bottom-0 bg-violet-400', 'left-1/2 -bottom-3 bg-green-300'].map((position) => (
      <span key={position} className={`published-success-dot absolute size-1.5 rounded-full ${position}`} />
    ))}
  </span>
);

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
const EMPTY_LIVE: SlotDetailPayload['live'] = [];
const EMPTY_PROVIDERS: readonly string[] = [];
const EMPTY_NATIVE_ACCOUNTS: SlotDetailPayload['nativeAccounts'] = [];

function deleteSlotErrorCopy(
  error: unknown,
  t: ReturnType<typeof useI18n>['t'],
): { headline: string; detail: string | null } {
  const status = error instanceof HttpStatusError ? error.status : null;
  let headline = t('posts.deleteError');
  if (status === 404) headline = t('posts.deleteErrorNotFound');
  if (status === 409) headline = t('posts.deleteErrorConflict');
  const detail = status === 409 && error instanceof Error && error.message !== '' ? error.message : null;
  return { headline, detail };
}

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
  live = EMPTY_LIVE,
  providers = EMPTY_PROVIDERS,
  nativeAccounts = EMPTY_NATIVE_ACCOUNTS,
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
  live?: SlotDetailPayload['live'];
  providers?: readonly string[];
  nativeAccounts?: SlotDetailPayload['nativeAccounts'];
  personaName?: string;
  statusLabel?: string;
}) => {
  const { t } = useI18n();
  const router = useRouter();
  const deleteSlot = useDeleteSlotMutation();
  const [editing, setEditing] = useState(false);
  const [editSaved, setEditSaved] = useState(false);
  const [armed, setArmed] = useState(false);
  const retrying = useIsMutating({ mutationKey: RETRY_SLOT_MUTATION_KEY }) > 0;

  useEffect(() => {
    if (!editSaved) return;
    const timer = setTimeout(() => setEditSaved(false), 2400);
    return () => clearTimeout(timer);
  }, [editSaved]);

  useEffect(() => {
    const openEditor = (): void => setEditing(true);
    document.addEventListener('post:edit-request', openEditor);
    return () => document.removeEventListener('post:edit-request', openEditor);
  }, []);

  const canEdit =
    slot.status === 'ready' || slot.status === 'failed' || slot.status === 'expired';
  const canDelete =
    slot.status === 'ready' || slot.status === 'failed' || slot.status === 'expired' || slot.status === 'awaiting_approval';
  const mutationErrorCopy = deleteSlot.isError ? deleteSlotErrorCopy(deleteSlot.error, t) : null;
  const mutationError = mutationErrorCopy?.headline ?? null;
  const mutationErrorDetail = mutationErrorCopy?.detail ?? null;

  const handleDelete = (): void => {
    if (!armed) {
      setArmed(true);
      return;
    }
    deleteSlot.mutate(slot.id, { onSuccess: () => router.push('/posts') });
  };

  const mediaNode = slotMediaNode(slot, publishLinks);
  const dispatchNode = (
    <SlotDispatchNotice slotId={slot.id} dispatch={slot.dispatch} timezone={timezone} locale={locale} />
  );
  const failureNode = (
    <PostFailureNotice slotId={slot.id} status={slot.status} error={slot.error} retry={slot.retry} userNotices={slot.userNotices} providerFailures={slot.providerFailures} />
  );
  const descriptionNode = <DescriptionSection description={slot.description} />;
  const firstCommentNode = (
    <FirstCommentSection firstComment={slot.firstComment} warnings={slot.commentWarnings} />
  );
  const metricsNode = slot.status === 'published'
    ? <PostMetricsSection windows={metrics} accounts={accounts} publishedAt={slot.publishedAt} daily={dailyMetrics} live={live} />
    : null;
  const actionsNode = publishLinks.length > 0 ? (
    <section aria-label={t('posts.actionsLabel')}>
      <p className="text-xs font-semibold text-muted-foreground">{t('posts.actionsLabel')}</p>
      <div className="mt-3 grid gap-2">
        {publishLinks.map((link) => (
          <a key={`${link.provider}:${link.url}`} href={link.url} target="_blank" rel="noopener noreferrer" className="rounded-full bg-secondary px-4 py-2.5 text-center text-sm font-bold text-primary hover:bg-sunken">
            {t('posts.openOnProvider', { provider: PROVIDER_LABELS[link.provider] })}
          </a>
        ))}
      </div>
    </section>
  ) : null;
  const scheduleNode = <ScheduleSection slot={slot} timezone={timezone} publishMode={publishMode} locale={locale} />;
  const rescheduleNode = <RescheduleSection slot={slot} timezone={timezone} publishMode={publishMode} />;
  const accountsNode = (
    <>
      <PostAccountsSection accounts={accounts} publishLinks={publishLinks} />
      <NativeAccountsSection
        slotId={slot.id}
        nativeAccounts={nativeAccounts}
        timezone={timezone}
        locale={locale}
      />
    </>
  );
  const technicalNode = (
    <details className="mt-6">
      <summary className="cursor-pointer text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('posts.technicalTitle')}</summary>
      <PostIdSection postId={slot.id} />
    </details>
  );
  const captionNode = editing ? (
    <PostEditor slot={slot} providers={providers} onDone={(saved) => { setEditing(false); if (saved) setEditSaved(true); }} />
  ) : (
    <div className="mt-6" id="post-editor">
      <h2 className="text-2xl leading-tight font-bold tracking-[-0.02em] text-primary">
        {slot.title ?? t('posts.unknownTitle')}
      </h2>
      {descriptionNode}
      {firstCommentNode}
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
          {dispatchNode}
          {(!editing || slot.status === 'expired') && failureNode}
          {captionNode}
        </div>
        <aside className="min-w-0 space-y-4" data-testid="detail-rail">
          <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">{accountsNode}</div>
          {metricsNode !== null && (
            <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">{metricsNode}</div>
          )}
          {actionsNode !== null && (
            <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">{actionsNode}</div>
          )}
          <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">{detailsNode}</div>
        </aside>
      </div>

      {editSaved && (
        <p
          role="status"
          data-testid="edit-success"
          className="published-success fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-green-500 px-5 py-2.5 text-sm font-bold whitespace-nowrap text-black shadow-lg motion-reduce:animate-none"
        >
          <span className="published-success-check flex size-5 items-center justify-center rounded-full bg-black/15">
            <Check className="size-3.5" strokeWidth={3.5} aria-hidden />
          </span>
          {t('posts.editSavedSuccess')}
          <span aria-hidden className="published-success-ring pointer-events-none absolute inset-0 rounded-full border-2 border-green-400" />
        </p>
      )}

      {mutationError && (
        <p className="mt-6 rounded-xl bg-destructive-soft p-3 text-sm text-destructive" role="alert">
          {mutationError}
          {mutationErrorDetail && <span className="mt-1 block">{mutationErrorDetail}</span>}
        </p>
      )}

      {(canEdit || canDelete) && (
        <div className="mt-8 flex flex-wrap items-center gap-2 border-t border-line pt-6">
          {canDelete && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleteSlot.isPending || retrying || editing}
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

const DetailNotFound = ({ message, onRetry }: { message?: string; onRetry?: () => void }) => {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-3xl py-16 text-center">
      <p className="text-sm font-semibold text-primary">{message ?? t('posts.notFound')}</p>
      <div className="mt-4 flex items-center justify-center gap-3">
        <Button asChild size="sm">
          <Link href="/posts">{t('posts.back')}</Link>
        </Button>
        {onRetry !== undefined && (
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            {t('posts.detailRetry')}
          </Button>
        )}
      </div>
    </div>
  );
};
