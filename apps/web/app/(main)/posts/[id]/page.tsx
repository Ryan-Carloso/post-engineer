'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { RETRY_SLOT_MUTATION_KEY } from '@/lib/api-slot-retry';
import { Check } from 'lucide-react';
import {
  usePostDetailQuery,
  useDeleteSlotMutation,
  type SlotDetailPayload,
  type PostDetail,
} from '@/lib/api';
import { ScheduleSection } from './schedule-section';
import { PostAccountsSection } from './post-accounts-section';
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
import { PostWhopRevenue } from './post-whop-revenue';
import { PostEditor } from './post-editor';
import { RescheduleSection } from './reschedule-section';
import { PromptSection } from './prompt-section';
import type { PostPromptFacts } from '@/lib/slot-detail';
import { usePostAccountCards, type AccountCardData } from './account-cards';
import type { PublishLink } from '@/lib/publish-links';
import { PROVIDER_LABELS, scheduleAccountIds } from '@/lib/account-options';
import { SectionLabel } from '@/components/ui/section-label';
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
import { ThumbnailTagsSection } from './thumbnail-tags-section';
import { isThumbnailTaggable } from '@/lib/contracts/thumbnail-tags';
import { Button } from '@/components/ui/button';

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

  return (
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
          personaId={slotDetail.schedule.personaId}
          statusLabel={statusView.label}
          detailId={id}
        />
      )}
    </div>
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
  personaName = '',
  personaId = null,
  statusLabel = '',
  detailId,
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
  personaId?: string | null;
  statusLabel?: string;
  detailId?: string;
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
    slot.status === 'ready' || slot.status === 'failed' || slot.status === 'expired';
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
    <PostFailureNotice slotId={slot.id} status={slot.status} error={slot.error} retry={slot.retry} userNotices={slot.userNotices} providerFailures={slot.providerFailures} title={slot.title} description={slot.description} firstComment={slot.firstComment} providers={providers} />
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
      <SectionLabel>{t('posts.actionsLabel')}</SectionLabel>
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
      <SectionLabel as="summary" className="cursor-pointer">{t('posts.technicalTitle')}</SectionLabel>
      <PostIdSection postId={slot.id} />
    </details>
  );
  const captionNode = editing ? (
    <PostEditor slot={slot} providers={providers} onDone={(saved) => { setEditing(false); if (saved) setEditSaved(true); }} />
  ) : (
    <div className="mt-6" id="post-editor">
      <h2 className="text-2xl leading-tight font-bold tracking-tight text-primary">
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
      <SectionLabel>{t('posts.detailsCardTitle')}</SectionLabel>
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
          {isThumbnailTaggable(providers, publishLinks.map((link) => link.provider)) && <ThumbnailTagsSection postId={slot.id} detailId={detailId ?? slot.id} stored={slot.thumbnailTags ?? null} />}
          {dispatchNode}
          {(!editing || slot.status === 'expired') && failureNode}
          {captionNode}
        </div>
        <aside className="min-w-0 space-y-4" data-testid="detail-rail">
          <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">{accountsNode}</div>
          {metricsNode !== null && (
            <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">{metricsNode}</div>
          )}
          {slot.status === 'published' && (
            <div className="rounded-2xl bg-card p-4 [&>*:first-child]:mt-0">
              <PostWhopRevenue personaId={personaId} postId={slot.id} />
            </div>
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
            <Button variant="ghost"
              type="button"
              onClick={handleDelete}
              disabled={deleteSlot.isPending || retrying || editing}
              className={`rounded-xl px-4 py-2 text-sm font-semibold text-destructive-foreground disabled:opacity-50 ${
                armed ? 'bg-destructive-hover' : 'bg-destructive hover:bg-destructive-hover'
              }`}
            >
              {armed ? t('posts.deleteConfirm') : t('posts.delete')}
            </Button>
          )}
        </div>
      )}
    </section>
  );
};

