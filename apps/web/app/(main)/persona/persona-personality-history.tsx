'use client';

import { useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import type { PersonaPersonalityAuthor, PersonaPersonalityVersion } from '@/lib/contracts/persona-personality';
import { diffPersonaPersonalityFields, parsePersonaPersonalityMarkdown, type PersonaPersonalityFieldDiff } from '@/lib/contracts/persona-personality-markdown';
import { usePersonaPersonalityVersionsQuery, useRollbackPersonaPersonalityMutation } from '@/lib/persona-personality-versions-api';
import { usePersonaPersonalityWriting } from '@/lib/persona-personality-api';
import { InlineFieldError } from '@/components/ui/form-field';
import { Badge } from '@/components/ui/badge';

const AUTHOR_LABELS: Record<PersonaPersonalityAuthor, TranslationKey> = {
  owner: 'personaPersonality.historyAuthorOwner',
  agent: 'personaPersonality.historyAuthorAgent',
  migration: 'personaPersonality.historyAuthorMigration',
};

type HistoryStatus = { kind: 'idle' } | { kind: 'done'; restoredFrom: number; saved: number } | { kind: 'error' };

const LINK_CLASS = 'text-xs font-semibold underline-offset-2 hover:underline disabled:opacity-60';

function useReasonText(): (item: PersonaPersonalityVersion) => string {
  const { t } = useI18n();
  return (item) => {
    if (item.restoredFrom !== null) return t('personaPersonality.historyRollbackReason', { version: String(item.restoredFrom) });
    return item.reason ?? t('personaPersonality.historyNoReason');
  };
}

interface PersonaPersonalityHistoryProps {
  personaId: string;
  hasPersonality: boolean;
  draftDirty: boolean;
}

export function PersonaPersonalityHistory({ personaId, hasPersonality, draftDirty }: PersonaPersonalityHistoryProps) {
  const { t } = useI18n();
  const query = usePersonaPersonalityVersionsQuery(personaId);
  const rollback = useRollbackPersonaPersonalityMutation(personaId);
  const writing = usePersonaPersonalityWriting(personaId);
  const [confirming, setConfirming] = useState<number | null>(null);
  const [status, setStatus] = useState<HistoryStatus>({ kind: 'idle' });
  const versions = query.data?.pages.flatMap((page) => page.versions);
  const currentVersion = hasPersonality && versions !== undefined && versions.length > 0 ? versions[0].version : null;
  const restorable = versions !== undefined && versions.some((item) => item.version !== currentVersion);

  const handleRollback = (target: PersonaPersonalityVersion) => {
    if (draftDirty) return;
    setConfirming(null);
    setStatus({ kind: 'idle' });
    rollback.mutate(target, {
      onSuccess: (result) => setStatus({ kind: 'done', restoredFrom: result.rollback.restoredFrom, saved: result.rollback.version }),
      onError: () => setStatus({ kind: 'error' }),
    });
  };

  return (
    <div className="space-y-3 border-t border-line pt-4" data-testid="persona-personality-history">
      <div>
        <h3 className="text-sm font-semibold text-ink">{t('personaPersonality.historyTitle')}</h3>
        <p className="text-xs text-muted-text">{t('personaPersonality.historyNote')}</p>
      </div>
      {query.isPending ? <p className="text-sm text-muted-text">{t('personaPersonality.historyLoading')}</p> : null}
      {query.isError ? <InlineFieldError message={t('personaPersonality.historyLoadError')} /> : null}
      {versions !== undefined && versions.length === 0 ? (
        <p className="text-sm text-muted-text" data-testid="persona-personality-history-empty">{t('personaPersonality.historyEmpty')}</p>
      ) : null}
      {draftDirty && restorable ? (
        <p className="text-xs text-muted-text" data-testid="persona-personality-history-dirty">{t('personaPersonality.historyDirtyHint')}</p>
      ) : null}
      {versions !== undefined && versions.length > 0 ? (
        <ol className="space-y-2" data-testid="persona-personality-history-list">
          {versions.map((item, index) => (
            <PersonaPersonalityHistoryItem
              key={item.version}
              item={item}
              previous={versions[index + 1]}
              current={item.version === currentVersion}
              confirming={confirming === item.version}
              busy={writing || draftDirty}
              onAsk={() => setConfirming(item.version)}
              onCancel={() => setConfirming(null)}
              onConfirm={() => handleRollback(item)}
            />
          ))}
        </ol>
      ) : null}
      {query.hasNextPage ? (
        <button
          type="button"
          onClick={() => void query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
          data-testid="persona-personality-history-more"
          className={`${LINK_CLASS} text-accent`}
        >
          {t('personaPersonality.historyLoadMore')}
        </button>
      ) : null}
      {rollback.isPending ? <p className="text-sm text-muted-text" role="status">{t('personaPersonality.rollbackPending')}</p> : null}
      {status.kind === 'done' ? (
        <p className="text-sm text-success" role="status" data-testid="persona-personality-rollback-done">
          {t('personaPersonality.rollbackDone', { version: String(status.restoredFrom), saved: String(status.saved) })}
        </p>
      ) : null}
      {status.kind === 'error' ? <InlineFieldError message={t('personaPersonality.rollbackError')} /> : null}
    </div>
  );
}

interface PersonaPersonalityHistoryItemProps {
  item: PersonaPersonalityVersion;
  previous: PersonaPersonalityVersion | undefined;
  current: boolean;
  confirming: boolean;
  busy: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}

function formatDiffValue(value: PersonaPersonalityFieldDiff['before'], empty: string): string {
  if (value === null) return empty;
  return Array.isArray(value) ? value.join(', ') : value;
}

function PersonaPersonalityHistoryItem({ item, previous, current, confirming, busy, onAsk, onCancel, onConfirm }: PersonaPersonalityHistoryItemProps) {
  const { t, locale } = useI18n();
  const reasonText = useReasonText();
  const version = String(item.version);
  const date = new Date(item.createdAt).toLocaleString(locale === 'pt' ? 'pt-BR' : 'en-US');
  const before = previous === undefined ? null : parsePersonaPersonalityMarkdown(previous.markdown);
  const after = parsePersonaPersonalityMarkdown(item.markdown);
  const diffs = before !== null && before.ok && after.ok ? diffPersonaPersonalityFields(before.value, after.value) : [];
  return (
    <li className="rounded-xl border border-line p-3" data-testid={`persona-personality-version-${version}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-ink">{t('personaPersonality.historyVersion', { version })}</span>
        {current ? <Badge variant="success">{t('personaPersonality.historyCurrent')}</Badge> : null}
        <span className="text-xs text-muted-text">{t(AUTHOR_LABELS[item.author])}</span>
        <span className="text-xs text-muted-text">{date}</span>
      </div>
      <p className="mt-1 text-sm text-ink-soft">{reasonText(item)}</p>
      {previous !== undefined && diffs.length > 0 ? (
        <dl className="mt-2 space-y-2" data-testid={`persona-personality-version-diff-${version}`}>
          {diffs.map((diff) => (
            <div key={diff.field} className="text-sm">
              <dt className="font-semibold text-ink">{t(`personaPersonality.${diff.field}` as TranslationKey)}</dt>
              <dd className="text-ink-soft">
                {t('personaPersonality.historyBefore')} {formatDiffValue(diff.before, t('personaPersonality.proposalEmpty'))}
              </dd>
              <dd className="text-ink">
                {t('personaPersonality.historyAfter')} {formatDiffValue(diff.after, t('personaPersonality.proposalEmpty'))}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {current ? null : (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {confirming ? (
            <>
              <span className="text-xs text-ink">{t('personaPersonality.rollbackConfirm', { version })}</span>
              <button
                type="button"
                onClick={onConfirm}
                disabled={busy}
                data-testid={`persona-personality-rollback-confirm-${version}`}
                className={`${LINK_CLASS} text-accent`}
              >
                {t('personaPersonality.rollbackConfirmYes')}
              </button>
              <button type="button" onClick={onCancel} disabled={busy} className={`${LINK_CLASS} text-muted-text`}>
                {t('personaPersonality.rollbackCancel')}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onAsk}
              disabled={busy}
              data-testid={`persona-personality-rollback-${version}`}
              className={`${LINK_CLASS} text-accent`}
            >
              {t('personaPersonality.rollback')}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
