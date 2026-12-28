'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { RETRY_SLOT_MUTATION_KEY } from '@/lib/api-slot-retry';
import { ArrowUpRight, Check } from 'lucide-react';
import {
  usePostDetailQuery,
  useDeleteSlotMutation,
  type SlotDetailPayload,
  type PostDetail,
} from '@/lib/api';
import { ScheduleSection } from './schedule-section';
import { PostAccountsSection } from './post-accounts-section';
import { PostCoverageWarning } from './post-coverage-warning';
import {
  EMPTY_DAILY_METRICS,
  EMPTY_LIVE,
  EMPTY_NATIVE_ACCOUNTS,
  EMPTY_PROVIDERS,
  slotMediaNode,
} from './post-slot-media';
import { deleteSlotErrorCopy } from '@/lib/delete-slot-error';
import { ScriptSection } from './script-section';
import { PostMetricsSection } from './post-metrics-section';
import { hasLiveViews, PostStats } from './post-stats';
import { PostWhopRevenue } from './post-whop-revenue';
import { PostEditor } from './post-editor';
import { RescheduleSection } from './reschedule-section';
import { PromptSection } from './prompt-section';
import type { PostPromptFacts } from '@/lib/slot-detail';
import { composerMediaKindForSlot } from '@/lib/coverage-warning';
import { usePostAccountCards, type AccountCardData } from './account-cards';
import type { PublishLink } from '@/lib/publish-links';
import { PROVIDER_LABELS, scheduleAccountIds } from '@/lib/account-options';
import { formatDateTime } from '@/lib/format-datetime';
import { personaKitHref } from '@/lib/persona-kit';
import { DetailDisclosure, DetailDisclosureList, DetailPage } from '@/components/ui/detail-page';
import { useI18n } from '@/lib/i18n/provider';
import { scrubSecretValues } from '@/lib/scrub-error-text';
import { PostFailureNotice } from './post-failure-notice';
import { DetailHeader } from './detail-header';
import { DetailNotFound } from './detail-not-found';
import { PostIdSection } from './post-id-section';
import { FirstCommentSection } from './first-comment-section';
import { RouteLoading } from '@/components/ui/route-loading';
import { DescriptionSection } from './description-section';
import { NativeAccountsSection } from './native-accounts-section';
import { SlotDispatchNotice, detailStatusView } from './dispatch-notice';
import { HoldButton } from '@/components/motion/hold-button';

function postDate(post: PostDetail, locale: 'pt' | 'en'): string | null {
  if (post.slot.status !== 'published' && post.schedule.publishMode === 'asap') return null;
  const at = post.slot.status === 'published' ? post.slot.publishedAt : post.slot.slotAt;
  return at === null ? null : formatDateTime(at, locale, post.schedule.timezone);
}

export default function PostDetailPage() {
  const { t, locale } = useI18n();
  const params = useParams();
  const id = typeof params.id === 'string' ? params.id : '';

  const postQuery = usePostDetailQuery(id);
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

  if (isLoading) return <RouteLoading />;

  const loadError = postQuery.isError
    ? (postQuery.error instanceof Error ? postQuery.error.message : null)
    : null;
  if (loadError) {
    return (
      <DetailNotFound
        message={t('posts.detailLoadError')}
        detail={scrubSecretValues(loadError)}
        onRetry={() => {
          void postQuery.refetch();
        }}
      />
    );
  }
  if (!post) return <DetailNotFound />;

  const statusView = detailStatusView(slot?.status, slot?.dispatch?.nativeYouTubeAt, slotDetail?.schedule.timezone, locale, t);

  const nativeAt = slot?.dispatch?.nativeYouTubeAt;
  const statusHasDate = typeof nativeAt === 'string' && nativeAt !== '';
  const personaId = post.schedule.personaId;

  return (
    <DetailPage>
      <DetailHeader
        title={slot?.title ?? t('posts.unknownTitle')}
        canEdit={slot?.status === 'ready'}
        statusLabel={statusView.label}
        statusStyle={statusView.style}
        celebrating={celebrating}
        date={statusHasDate ? null : postDate(post, locale)}
        persona={post.persona !== null && personaId !== null ? (
          <Link href={personaKitHref(personaId)} className="underline-offset-4 hover:text-ink hover:underline">{personaName}</Link>
        ) : personaName}
      />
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
          personaId={slotDetail.schedule.personaId}
          pinterestBoardId={slotDetail.schedule.pinterestBoardId}
        />
      )}
    </DetailPage>
  );
}

function PublishedLink({ link }: { link: PublishLink }) {
  const { t } = useI18n();
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="published-link"
      className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-ink underline-offset-4 hover:underline"
    >
      {t('posts.openOnProvider', { provider: PROVIDER_LABELS[link.provider] })}
      <ArrowUpRight aria-hidden className="size-4" />
    </a>
  );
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
  personaId = null,
  pinterestBoardId = null,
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
  personaId?: string | null;
  pinterestBoardId?: string | null;
}) => {
  const { t } = useI18n();
  const router = useRouter();
  const deleteSlot = useDeleteSlotMutation();
  const [editing, setEditing] = useState(false);
  const [editSaved, setEditSaved] = useState(false);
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

  const published = slot.status === 'published';
  const canChange =
    slot.status === 'ready' || slot.status === 'failed' || slot.status === 'expired';
  const mutationErrorCopy = deleteSlot.isError ? deleteSlotErrorCopy(deleteSlot.error, t) : null;
  const mutationError = mutationErrorCopy?.headline ?? null;
  const mutationErrorDetail = mutationErrorCopy?.detail ?? null;

  const handleDelete = (): void => {
    deleteSlot.mutate(slot.id, { onSuccess: () => router.push('/posts') });
  };

  const coverageNode = (
    <PostCoverageWarning
      personaId={personaId}
      postProviders={providers}
      mediaKind={composerMediaKindForSlot(slot.media)}
      pinterestBoardId={pinterestBoardId}
    />
  );
  const mediaNode = slotMediaNode(slot, publishLinks);
  const dispatchNode = (
    <SlotDispatchNotice slotId={slot.id} dispatch={slot.dispatch} timezone={timezone} locale={locale} />
  );
  const failureNode = (
    <PostFailureNotice slotId={slot.id} status={slot.status} error={slot.error} retry={slot.retry} userNotices={slot.userNotices} providerFailures={slot.providerFailures} title={slot.title} description={slot.description} firstComment={slot.firstComment} providers={providers} />
  );
  const descriptionNode = <DescriptionSection description={slot.description} />;
  const firstCommentNode = (
    <FirstCommentSection firstComment={slot.firstComment} warnings={slot.commentWarnings} />
  );
  const captionNode = editing ? (
    <PostEditor slot={slot} providers={providers} onDone={(saved) => { setEditing(false); if (saved) setEditSaved(true); }} />
  ) : (
    <div id="post-editor">{descriptionNode}</div>
  );
  return (
    <section aria-label={t('posts.detailsTitle')}>
      <div className="mt-6 space-y-8" data-testid="detail-main-column">
        {dispatchNode}
        {(!editing || slot.status === 'expired') && failureNode}
        {coverageNode}
        {mediaNode}
        {published && (hasLiveViews(live) || publishLinks.length === 1) && (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
            <PostStats live={live} />
            {publishLinks.length === 1 && <PublishedLink link={publishLinks[0]} />}
          </div>
        )}
        {captionNode}
        <DetailDisclosureList>
          {!editing && firstCommentNode}
          {published && metrics.length > 0 && (
            <DetailDisclosure label={t('posts.metricsTitle')} testId="post-metrics" open={!hasLiveViews(live)}>
              <PostMetricsSection windows={metrics} accounts={accounts} publishedAt={slot.publishedAt} daily={dailyMetrics} live={live} />
            </DetailDisclosure>
          )}
          <PostAccountsSection accounts={accounts} publishLinks={publishLinks} />
          {nativeAccounts.length > 0 && (
            <DetailDisclosure
              label={t('posts.nativeAccountsLabel')}
              testId="post-native-accounts"
              open={nativeAccounts.some((account) => account.status === 'out_of_sync')}
            >
              <NativeAccountsSection slotId={slot.id} nativeAccounts={nativeAccounts} timezone={timezone} locale={locale} />
            </DetailDisclosure>
          )}
          <DetailDisclosure label={t('posts.detailsCardTitle')} testId="post-details">
            <div>
              <ScheduleSection slot={slot} timezone={timezone} publishMode={publishMode} />
              <PromptSection prompt={prompt} />
              <RescheduleSection slot={slot} timezone={timezone} publishMode={publishMode} />
            </div>
            <ScriptSection script={script} />
            {published && <PostWhopRevenue personaId={personaId} postId={slot.id} />}
            <PostIdSection postId={slot.id} />
            {canChange && (
              <div>
                <HoldButton
                  onHold={handleDelete}
                  confirmMessage={t('posts.deleteConfirm')}
                  disabled={deleteSlot.isPending || retrying || editing}
                  size="sm"
                  className="-ml-3 text-destructive hover:bg-destructive-soft hover:text-destructive"
                >
                  {t('posts.delete')}
                </HoldButton>
                {mutationError && (
                  <p className="mt-3 rounded-lg bg-destructive-soft p-3 text-sm text-destructive" role="alert">
                    {mutationError}
                    {mutationErrorDetail && <span className="mt-1 block">{mutationErrorDetail}</span>}
                  </p>
                )}
              </div>
            )}
          </DetailDisclosure>
        </DetailDisclosureList>
      </div>

      {editSaved && (
        <p
          role="status"
          data-testid="edit-success"
          className="published-success fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-green-500 px-5 py-2.5 text-sm font-bold whitespace-nowrap text-black shadow-lg motion-reduce:animate-none md:bottom-6"
        >
          <span className="published-success-check flex size-5 items-center justify-center rounded-full bg-black/15">
            <Check className="size-3.5" strokeWidth={3.5} aria-hidden />
          </span>
          {t('posts.editSavedSuccess')}
          <span aria-hidden className="published-success-ring pointer-events-none absolute inset-0 rounded-full border-2 border-green-400" />
        </p>
      )}
    </section>
  );
};
