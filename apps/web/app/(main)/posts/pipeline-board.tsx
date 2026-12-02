'use client';

import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { pipelineColumn, PIPELINE_ATTENTION_STATUSES, type PipelineColumn, type PipelineStatus } from '@/lib/pipeline-contract';
import { usePipelineMoveMutation, usePipelinePostsQuery, type PipelineMoveInput, type PipelinePostView } from '@/lib/pipeline-client';
import { useMounted } from '@/hooks/use-mounted';
import { usePersonaListQuery } from '@/lib/api';
import { SelectField } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const COLUMNS: PipelineColumn[] = ['prompt', 'script', 'video', 'scheduled'];

const COLUMN_KEY: Record<PipelineColumn, TranslationKey> = {
  prompt: 'posts.columnPrompt',
  script: 'posts.columnScript',
  video: 'posts.columnVideo',
  scheduled: 'posts.columnScheduled',
};

const COLUMN_TONE: Record<PipelineColumn, string> = {
  prompt: 'border-line',
  script: 'border-warning',
  video: 'border-warning',
  scheduled: 'border-success',
};

export function pipelineAttentionCount(posts: readonly { pipelineStatus: PipelineStatus }[]): number {
  return posts.filter((post) => (PIPELINE_ATTENTION_STATUSES as readonly string[]).includes(post.pipelineStatus)).length;
}

function toDatetimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) return '';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function PipelineBoard(): ReactNode {
  const { t } = useI18n();
  const mounted = useMounted();
  const query = usePipelinePostsQuery();
  const personas = usePersonaListQuery();
  const move = usePipelineMoveMutation();
  const [network, setNetwork] = useState('all');
  const [personaId, setPersonaId] = useState('all');
  const [openScript, setOpenScript] = useState<string | null>(null);
  const posts = query.data?.posts ?? [];
  const networks = useMemo(() => [...new Set(posts.flatMap((post) => post.providers))].sort(), [posts]);
  const personaOptions = personas.data ?? [];
  const visible = posts.filter((post) => {
    if (personaId !== 'all' && post.personaId !== personaId) return false;
    if (network !== 'all' && !post.providers.includes(network)) return false;
    return true;
  });
  const act = (id: string, status: PipelineStatus, fields: Omit<PipelineMoveInput, 'id' | 'status'> = {}): void => {
    move.mutate({ id, status, ...fields });
  };

  if (!mounted || query.isPending) {
    return (
      <div className="mt-4 rounded-xl border border-line bg-card p-6 text-sm text-muted-text" data-testid="pipeline-loading">
        {t('posts.pipelineLoading')}
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="mt-4 rounded-xl border border-line bg-card p-6 text-sm text-destructive">
        <p>{t('posts.pipelineLoadError')}</p>
        <Button type="button" className="mt-3" onClick={() => void query.refetch()}>{t('posts.pipelineRetryLoad')}</Button>
      </div>
    );
  }

  return (
    <div className="mt-4">
      <div className="mb-4 flex flex-wrap gap-3">
        <SelectField
          aria-label={t('posts.pipelineFilterNetwork')}
          value={network}
          onValueChange={setNetwork}
          options={[{ value: 'all', label: t('posts.pipelineFilterAll') }, ...networks.map((item) => ({ value: item, label: item }))]}
          data-testid="pipeline-network-filter"
        />
        <SelectField
          aria-label={t('posts.pipelineFilterPersona')}
          value={personaId}
          onValueChange={setPersonaId}
          options={[{ value: 'all', label: t('posts.pipelineFilterAll') }, ...personaOptions.map((persona) => ({ value: persona.id, label: persona.name }))]}
          data-testid="pipeline-persona-filter"
        />
      </div>
      <div className="grid gap-3 md:grid-cols-4" data-testid="pipeline-board">
        {COLUMNS.map((column) => {
          const cards = visible.filter((post) => pipelineColumn(post.pipelineStatus) === column);
          return (
            <section key={column} data-testid={`pipeline-column-${column}`} className={cn('flex max-h-[70vh] flex-col rounded-xl border bg-surface p-3', COLUMN_TONE[column])}>
              <h2 className="mb-2 flex items-center justify-between text-sm font-semibold text-ink">
                {t(COLUMN_KEY[column])}
                <span className="text-xs text-muted-text">{cards.length}</span>
              </h2>
              <div className="flex flex-col gap-2 overflow-y-auto">
                {cards.length === 0 ? <p className="text-xs text-muted-text">{t('posts.pipelineEmpty')}</p> : null}
                {cards.map((post) => (
                  <PipelineCard
                    key={post.id}
                    post={post}
                    pending={move.isPending}
                    scriptOpen={openScript === post.id}
                    onToggleScript={() => setOpenScript((current) => (current === post.id ? null : post.id))}
                    onMove={act}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
      {move.isError ? <p role="alert" className="mt-3 text-sm text-destructive">{t('posts.pipelineActionError')}</p> : null}
    </div>
  );
}

function PipelineCard({
  post,
  pending,
  scriptOpen,
  onToggleScript,
  onMove,
}: {
  post: PipelinePostView;
  pending: boolean;
  scriptOpen: boolean;
  onToggleScript: () => void;
  onMove: (id: string, status: PipelineStatus, fields?: Omit<PipelineMoveInput, 'id' | 'status'>) => void;
}): ReactNode {
  const { t, locale } = useI18n();
  const [reason, setReason] = useState('');
  const [publishAt, setPublishAt] = useState(() => toDatetimeLocalValue(post.slotAt));
  const [renderedAt] = useState(() => Date.now());
  const when = new Date(post.slotAt);
  const whenLabel = Number.isNaN(when.getTime()) ? post.slotAt : when.toLocaleString(locale === 'pt' ? 'pt-BR' : 'en-US');
  const publishAtValid = publishAt !== '' && !Number.isNaN(Date.parse(publishAt)) && new Date(publishAt).getTime() > renderedAt;
  return (
    <article data-testid={`pipeline-card-${post.id}`} className="rounded-lg border border-line bg-card p-3 text-sm">
      <p className="font-semibold text-ink">{post.title ?? t('posts.unknownTitle')}</p>
      <p className="mt-1 text-xs text-muted-text">{[post.personaName, post.providers.join(', '), whenLabel].filter((part) => part !== null && part !== '').join(' · ')}</p>
      {post.createdByKeyName !== null && post.createdByKeyName !== undefined ? <p className="mt-1 text-xs text-muted-text">{t('posts.pipelineKey', { name: post.createdByKeyName })}</p> : null}
      {post.lastMovedByKeyName !== null && post.lastMovedByKeyName !== undefined ? <p className="mt-1 text-xs text-muted-text">{t('posts.pipelineMovedBy', { name: post.lastMovedByKeyName })}</p> : null}
      {post.pipelineStatus === 'prompt' ? <p className="mt-2 text-xs text-muted-text">{t('posts.pipelineGenerating')}</p> : null}
      {post.pipelineError !== null && post.pipelineError !== undefined ? <p className="mt-2 text-xs text-destructive">{post.pipelineError}</p> : null}
      {post.rejectedReason !== null && post.rejectedReason !== undefined ? <p className="mt-2 text-xs text-muted-text">{post.rejectedReason}</p> : null}
      {post.pipelineStatus === 'video_awaiting_approval' && post.mediaUrl !== null && post.mediaUrl !== undefined ? (
        <video data-testid={`pipeline-video-${post.id}`} src={post.mediaUrl} poster={post.thumbnailUrl ?? undefined} controls preload="metadata" className="mt-2 w-full rounded-lg" />
      ) : null}
      {scriptOpen && post.script !== null && post.script !== undefined ? <pre className="mt-2 max-h-40 overflow-auto text-xs whitespace-pre-wrap text-ink">{post.script}</pre> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {post.pipelineStatus === 'prompt_failed' || post.pipelineStatus === 'rejected' ? (
          <Button type="button" disabled={pending} onClick={() => onMove(post.id, 'prompt')}>{t('posts.retryPrompt')}</Button>
        ) : null}
        {post.pipelineStatus === 'script_awaiting_approval' ? (
          <Button type="button" disabled={pending} onClick={onToggleScript}>{t(scriptOpen ? 'posts.hideScript' : 'posts.viewScript')}</Button>
        ) : null}
        {post.pipelineStatus === 'script_awaiting_approval' ? (
          <Button type="button" disabled={pending} onClick={() => onMove(post.id, 'video_generating')}>{t('posts.approve')}</Button>
        ) : null}
        {post.pipelineStatus === 'video_awaiting_approval' ? (
          <>
            <label className="w-full text-xs text-muted-text">
              {t('posts.pipelinePublishAt')}
              <input
                type="datetime-local"
                data-testid={`pipeline-publish-at-${post.id}`}
                value={publishAt}
                onChange={(event) => setPublishAt(event.target.value)}
                className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1 text-xs"
              />
            </label>
            <Button type="button" disabled={pending || !publishAtValid} onClick={() => onMove(post.id, 'scheduled', { publishAt: new Date(publishAt).toISOString() })}>{t('posts.approve')}</Button>
          </>
        ) : null}
        {post.pipelineStatus === 'script_awaiting_approval' || post.pipelineStatus === 'video_awaiting_approval' ? (
          <>
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t('posts.rejectReason')}
              className="w-full rounded-lg border border-line bg-surface px-2 py-1 text-xs"
            />
            <Button type="button" disabled={pending} onClick={() => onMove(post.id, 'rejected', { reason: reason.trim() !== '' ? reason.trim() : undefined })}>{t('posts.reject')}</Button>
          </>
        ) : null}
        {post.pipelineStatus === 'scheduled' ? (
          <Link href={`/posts/${post.id}`} className="text-xs font-semibold text-ink underline">{t('posts.openDetail')}</Link>
        ) : null}
      </div>
    </article>
  );
}
