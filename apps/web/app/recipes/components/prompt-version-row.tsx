'use client';

import { useQuery } from '@tanstack/react-query';
import { useI18n } from '@/lib/i18n/provider';
import { formatVersionDate } from '@/lib/relative-time';
import { SpinnerIcon } from '@/lib/ui';
import { InlineFieldError } from '@/components/ui/form-field';
import { SectionCaption } from '@/components/ui/section-header';
import { promptFailureKey } from '@/lib/user-prompts-client';
import { PromptVersionReadError, promptVersionQueryOptions } from '@/lib/use-user-prompts';
import { legacyPromptKind, type PromptKind } from '@/lib/contracts/prompts';
import type { PromptVersionSummary } from '@/lib/user-prompts-types';
import { PROMPT_KIND_LABEL_KEYS } from './user-prompt-form';

function sameAsCurrentVersion(
  entry: PromptVersionSummary,
  fullBody: string | undefined,
  currentBody: string,
  entryKind: PromptKind,
  currentKind: PromptKind,
): boolean {
  const sameBody = entry.previewTruncated ? fullBody === currentBody : entry.preview === currentBody;
  return sameBody && entryKind === currentKind;
}

const ACTION_CLASS =
  'rounded-lg border border-line bg-card px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-50';

export interface PromptVersionRowProps {
  slug: string;
  entry: PromptVersionSummary;
  currentTitle: string;
  currentBody: string;
  currentKind: PromptKind;
  expanded: boolean;
  disabled: boolean;
  onToggle: () => void;
  onRestore: () => void;
  onCompare: () => void;
}

export default function PromptVersionRow({
  slug,
  entry,
  currentTitle,
  currentBody,
  currentKind,
  expanded,
  disabled,
  onToggle,
  onRestore,
  onCompare,
}: PromptVersionRowProps): React.ReactElement {
  const { t, locale } = useI18n();
  const full = useQuery({ ...promptVersionQueryOptions(slug, entry.version), enabled: expanded });
  const entryKind = legacyPromptKind(entry.kind);
  const canRestore = !entry.current && !sameAsCurrentVersion(entry, full.data?.version.body, currentBody, entryKind, currentKind);

  let fullText: React.ReactNode = null;
  if (expanded) {
    if (full.isError) {
      fullText = (
        <InlineFieldError data-testid={`prompt-version-full-error-${entry.version}`} message={t(full.error instanceof PromptVersionReadError ? promptFailureKey(full.error.failure) : 'userPrompts.errorGeneric')} />
      );
    } else if (full.data === undefined) {
      fullText = (
        <p className="mt-2 flex items-center gap-2 text-sm text-muted-text">
          <SpinnerIcon />
        </p>
      );
    } else {
      fullText = (
        <pre
          data-testid={`prompt-version-full-${entry.version}`}
          className="mt-2 max-h-96 overflow-auto rounded-xl bg-surface p-3 font-mono text-xs leading-relaxed wrap-break-word whitespace-pre-wrap text-ink-soft"
        >
          {full.data.version.body}
        </pre>
      );
    }
  }

  return (
    <li data-testid={`prompt-version-${entry.version}`} className="rounded-2xl border border-hairline bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-ink">{t('userPrompts.versionLabel', { version: entry.version })}</span>
          {entry.current ? (
            <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-bold text-success ring-1 ring-success/30">
              {t('userPrompts.historyCurrent')}
            </span>
          ) : null}
          <span className="text-xs text-muted-text">{formatVersionDate(entry.createdAt, locale)}</span>
          <span className="text-xs text-muted-text" data-testid={`prompt-version-kind-${entry.version}`}>
            {t('userPrompts.kindLabel')}: {t(PROMPT_KIND_LABEL_KEYS[entryKind])}
          </span>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            data-testid={`prompt-version-toggle-${entry.version}`}
            className={ACTION_CLASS}
            disabled={disabled}
            aria-expanded={expanded}
            onClick={onToggle}
          >
            {t(expanded ? 'userPrompts.historyHideFull' : 'userPrompts.historyViewFull')}
          </button>
          {entry.version > 1 ? (
            <button
              type="button"
              data-testid={`prompt-version-changes-${entry.version}`}
              className={ACTION_CLASS}
              disabled={disabled}
              onClick={onCompare}
            >
              {t('userPrompts.historyChanges')}
            </button>
          ) : null}
          {canRestore ? (
            <button
              type="button"
              data-testid={`prompt-version-restore-${entry.version}`}
              className={ACTION_CLASS}
              disabled={disabled}
              onClick={onRestore}
            >
              {t('userPrompts.restoreButton')}
            </button>
          ) : null}
        </div>
      </div>
      {entry.title !== currentTitle ? (
        <SectionCaption>{t('userPrompts.historyTitleThen', { title: entry.title })}</SectionCaption>
      ) : null}
      {expanded ? (
        fullText
      ) : (
        <p className="mt-2 text-sm leading-relaxed wrap-break-word whitespace-pre-wrap text-ink-soft">
          {entry.preview}
          {entry.previewTruncated ? '…' : ''}
        </p>
      )}
    </li>
  );
}
