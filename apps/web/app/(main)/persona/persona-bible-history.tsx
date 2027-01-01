'use client';

import { useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import type { PersonaBibleAuthor, PersonaBibleVersion, PersonaBibleVersionOrigin } from '@/lib/contracts/persona-bible';
import { diffPersonaBibleFields, type PersonaBibleFieldDiff } from '@/lib/contracts/persona-personality-markdown';
import { usePersonaBibleVersionsQuery, useRollbackPersonaBibleMutation } from '@/lib/persona-bible-versions-api';
import { usePersonaBibleWriting } from '@/lib/persona-bible-api';
import { InlineFieldError } from '@/components/ui/form-field';
import { Badge } from '@/components/ui/badge';

const AUTHOR_LABELS: Record<PersonaBibleAuthor, TranslationKey> = {
  owner: 'personaBible.historyAuthorOwner',
  agent: 'personaBible.historyAuthorAgent',
};

const ORIGIN_DIRECT: TranslationKey = 'personaBible.historyOriginDirect';
const ORIGIN_PROPOSAL_OWNER: TranslationKey = 'personaBible.historyOriginProposalOwner';
const ORIGIN_PROPOSAL_AUTO: TranslationKey = 'personaBible.historyOriginProposalAuto';
const ORIGIN_ROLLBACK: TranslationKey = 'personaBible.historyOriginRollback';
const ORIGIN_LABELS: Record<PersonaBibleVersionOrigin, TranslationKey> = { direct: ORIGIN_DIRECT, proposal_owner: ORIGIN_PROPOSAL_OWNER, proposal_auto: ORIGIN_PROPOSAL_AUTO, rollback: ORIGIN_ROLLBACK };

type HistoryStatus = { kind: 'idle' } | { kind: 'done'; restoredFrom: number; saved: number } | { kind: 'error' };

const LINK_CLASS = 'text-xs font-semibold underline-offset-2 hover:underline disabled:opacity-60';

function useReasonText(): (item: PersonaBibleVersion) => string {
  const { t } = useI18n();
  return (item) => {
    if (item.restoredFrom !== null) return t('personaBible.historyRollbackReason', { version: String(item.restoredFrom) });
    return item.reason ?? t('personaBible.historyNoReason');
  };
}

interface PersonaBibleHistoryProps {
  personaId: string;
  hasBible: boolean;
  draftDirty: boolean;
}

export function PersonaBibleHistory({ personaId, hasBible, draftDirty }: PersonaBibleHistoryProps) {
  const { t } = useI18n();
  const query = usePersonaBibleVersionsQuery(personaId);
  const rollback = useRollbackPersonaBibleMutation(personaId);
  const writing = usePersonaBibleWriting(personaId);
  const [confirming, setConfirming] = useState<number | null>(null);
  const [status, setStatus] = useState<HistoryStatus>({ kind: 'idle' });
  const versions = query.data?.pages.flatMap((page) => page.versions);
  const currentVersion = hasBible && versions !== undefined && versions.length > 0 ? versions[0].version : null;
  const restorable = versions !== undefined && versions.some((item) => item.version !== currentVersion);

  const handleRollback = (target: PersonaBibleVersion) => {
    if (draftDirty) return;
    setConfirming(null);
    setStatus({ kind: 'idle' });
    rollback.mutate(target, {
      onSuccess: (result) => setStatus({ kind: 'done', restoredFrom: result.rollback.restoredFrom, saved: result.rollback.version }),
      onError: () => setStatus({ kind: 'error' }),
    });
  };

  return (
    <div className="space-y-3 border-t border-line pt-4" data-testid="persona-bible-history">
      <div>
        <h3 className="text-sm font-semibold text-ink">{t('personaBible.historyTitle')}</h3>
        <p className="text-xs text-muted-text">{t('personaBible.historyNote')}</p>
      </div>
      {query.isPending ? <p className="text-sm text-muted-text">{t('personaBible.historyLoading')}</p> : null}
      {query.isError ? <InlineFieldError message={t('personaBible.historyLoadError')} /> : null}
      {versions !== undefined && versions.length === 0 ? (
        <p className="text-sm text-muted-text" data-testid="persona-bible-history-empty">{t('personaBible.historyEmpty')}</p>
      ) : null}
      {draftDirty && restorable ? (
        <p className="text-xs text-muted-text" data-testid="persona-bible-history-dirty">{t('personaBible.historyDirtyHint')}</p>
      ) : null}
      {versions !== undefined && versions.length > 0 ? (
        <ol className="space-y-2" data-testid="persona-bible-history-list">
          {versions.map((item, index) => (
            <PersonaBibleHistoryItem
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
          data-testid="persona-bible-history-more"
          className={`${LINK_CLASS} text-accent`}
        >
          {t('personaBible.historyLoadMore')}
        </button>
      ) : null}
      {rollback.isPending ? <p className="text-sm text-muted-text" role="status">{t('personaBible.rollbackPending')}</p> : null}
      {status.kind === 'done' ? (
        <p className="text-sm text-success" role="status" data-testid="persona-bible-rollback-done">
          {t('personaBible.rollbackDone', { version: String(status.restoredFrom), saved: String(status.saved) })}
        </p>
      ) : null}
      {status.kind === 'error' ? <InlineFieldError message={t('personaBible.rollbackError')} /> : null}
    </div>
  );
}

interface PersonaBibleHistoryItemProps {
  item: PersonaBibleVersion;
  previous: PersonaBibleVersion | undefined;
  current: boolean;
  confirming: boolean;
  busy: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}

function formatDiffValue(value: PersonaBibleFieldDiff['before'], empty: string): string {
  if (value === null) return empty;
  return Array.isArray(value) ? value.join(', ') : value;
}

function PersonaBibleHistoryItem({ item, previous, current, confirming, busy, onAsk, onCancel, onConfirm }: PersonaBibleHistoryItemProps) {
  const { t, locale } = useI18n();
  const reasonText = useReasonText();
  const version = String(item.version);
  const date = new Date(item.createdAt).toLocaleString(locale === 'pt' ? 'pt-BR' : 'en-US');
  const diffs = previous === undefined ? [] : diffPersonaBibleFields(previous.bible, item.bible);
  return (
    <li className="rounded-xl border border-line p-3" data-testid={`persona-bible-version-${version}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-ink">{t('personaBible.historyVersion', { version })}</span>
        {current ? <Badge variant="success">{t('personaBible.historyCurrent')}</Badge> : null}
        <span className="text-xs text-muted-text">{t(AUTHOR_LABELS[item.author])}</span>
        {item.origin !== 'rollback' ? <span className="text-xs text-muted-text">{t(ORIGIN_LABELS[item.origin])}</span> : null}
        <span className="text-xs text-muted-text">{date}</span>
      </div>
      <p className="mt-1 text-sm text-ink-soft">{reasonText(item)}</p>
      {previous !== undefined && diffs.length > 0 ? (
        <dl className="mt-2 space-y-2" data-testid={`persona-bible-version-diff-${version}`}>
          {diffs.map((diff) => (
            <div key={diff.field} className="text-sm">
              <dt className="font-semibold text-ink">{t(`personaBible.${diff.field}` as TranslationKey)}</dt>
              <dd className="text-ink-soft">
                {t('personaBible.historyBefore')} {formatDiffValue(diff.before, t('personaBible.proposalEmpty'))}
              </dd>
              <dd className="text-ink">
                {t('personaBible.historyAfter')} {formatDiffValue(diff.after, t('personaBible.proposalEmpty'))}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {current ? null : (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {confirming ? (
            <>
              <span className="text-xs text-ink">{t('personaBible.rollbackConfirm', { version })}</span>
              <button
                type="button"
                onClick={onConfirm}
                disabled={busy}
                data-testid={`persona-bible-rollback-confirm-${version}`}
                className={`${LINK_CLASS} text-accent`}
              >
                {t('personaBible.rollbackConfirmYes')}
              </button>
              <button type="button" onClick={onCancel} disabled={busy} className={`${LINK_CLASS} text-muted-text`}>
                {t('personaBible.rollbackCancel')}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onAsk}
              disabled={busy}
              data-testid={`persona-bible-rollback-${version}`}
              className={`${LINK_CLASS} text-accent`}
            >
              {t('personaBible.rollback')}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
