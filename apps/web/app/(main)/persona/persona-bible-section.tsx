'use client';

import { useState } from 'react';
import { INPUT_CLASS, SpinnerIcon } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import {
  PERSONA_BIBLE_ITEM_MAX_LENGTH,
  PERSONA_BIBLE_LIST_MAX_ITEMS,
  PERSONA_BIBLE_TEXT_MAX_LENGTH,
  parsePersonaBibleValue,
} from '@/lib/contracts/persona-bible';
import {
  PersonaBibleSaveError,
  usePersonaBibleQuery,
  useSavePersonaBibleMutation,
  type PersonaBibleState,
} from '@/lib/persona-bible-api';
import {
  PERSONA_BIBLE_FIELD_ORDER,
  bibleToDraft,
  draftToBible,
  isListField,
  type PersonaBibleDraft,
} from '@/lib/persona-bible-form';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { PersonaSectionShell } from './persona-section-shell';

type Status = { kind: 'idle' } | { kind: 'saved' } | { kind: 'error'; message: string };

const PLACEHOLDERS: Partial<Record<keyof PersonaBibleDraft, TranslationKey>> = {
  summary: 'personaBible.summaryPlaceholder',
  backstory: 'personaBible.backstoryPlaceholder',
  audience: 'personaBible.audiencePlaceholder',
  tone: 'personaBible.tonePlaceholder',
  notes: 'personaBible.notesPlaceholder',
};

export function PersonaBibleSection({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaBibleQuery(personaId);
  const mutation = useSavePersonaBibleMutation(personaId);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  return (
    <PersonaSectionShell
      testId="persona-bible"
      errorField="persona-bible"
      sectionLabel={t('personaBible.sectionLabel')}
      title={t('personaBible.title')}
      note={t('personaBible.note')}
      saveFirstText={personaId === null ? t('personaBible.saveFirst') : null}
      loadingText={personaId !== null && query.isPending ? t('personaBible.loading') : null}
      loadErrorText={t('personaBible.loadError')}
      isError={query.isError}
      isFetching={query.isFetching}
      onRetry={() => void query.refetch()}
      showContent={personaId !== null && query.isSuccess}
    >
      {personaId !== null && query.isSuccess ? (
        <>
          <PersonaBibleForm
            key={query.dataUpdatedAt}
            stored={query.data}
            mutation={mutation}
            status={status}
            onStatus={setStatus}
          />
          {status.kind === 'error' ? <InlineFieldError message={status.message} /> : null}
        </>
      ) : null}
    </PersonaSectionShell>
  );
}

interface PersonaBibleFormProps {
  stored: PersonaBibleState;
  mutation: ReturnType<typeof useSavePersonaBibleMutation>;
  status: Status;
  onStatus: (status: Status) => void;
}

function PersonaBibleForm({ stored, mutation, status, onStatus }: PersonaBibleFormProps) {
  const { t, locale } = useI18n();
  const [draft, setDraft] = useState<PersonaBibleDraft>(() => bibleToDraft(stored.bible));
  const disabled = mutation.isPending;

  const handleSave = () => {
    const bible = draftToBible(draft);
    if (bible !== null) {
      const checked = parsePersonaBibleValue(bible);
      if (!checked.ok) {
        onStatus({ kind: 'error', message: t('personaBible.errInvalid', { detail: checked.error }) });
        return;
      }
    }
    onStatus({ kind: 'idle' });
    mutation.mutate(bible, {
      onSuccess: () => onStatus({ kind: 'saved' }),
      onError: (error) => {
        const detail = error instanceof PersonaBibleSaveError && error.status === 400 ? error.detail : null;
        onStatus({ kind: 'error', message: detail === null ? t('personaBible.errSave') : t('personaBible.errInvalid', { detail }) });
      },
    });
  };

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        {PERSONA_BIBLE_FIELD_ORDER.map((field) => {
          const list = isListField(field);
          const placeholder = PLACEHOLDERS[field];
          return (
            <FieldLabel key={field} className={cn(!list && 'sm:col-span-2')}>
              {t(`personaBible.${field}` as TranslationKey)}
              <textarea
                className={cn(INPUT_CLASS, 'min-h-24 resize-y text-sm leading-5')}
                maxLength={list ? PERSONA_BIBLE_LIST_MAX_ITEMS * (PERSONA_BIBLE_ITEM_MAX_LENGTH + 1) : PERSONA_BIBLE_TEXT_MAX_LENGTH}
                value={draft[field]}
                disabled={disabled}
                placeholder={placeholder === undefined ? undefined : t(placeholder)}
                data-testid={`persona-bible-${field}`}
                onChange={(event) => {
                  const value = event.target.value;
                  setDraft((current) => ({ ...current, [field]: value }));
                  if (status.kind !== 'idle') onStatus({ kind: 'idle' });
                }}
              />
              {list ? <span className="mt-1 block text-xs font-normal text-muted-text">{t('personaBible.listHint')}</span> : null}
            </FieldLabel>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={disabled}
          data-testid="persona-bible-save"
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {mutation.isPending ? <SpinnerIcon /> : null}
          {t(mutation.isPending ? 'personaBible.saving' : 'personaBible.save')}
        </button>
        {status.kind === 'saved' ? (
          <span role="status" className="text-sm text-success" data-testid="persona-bible-saved">{t('personaBible.saved')}</span>
        ) : null}
        {status.kind !== 'saved' && stored.bibleUpdatedAt !== null ? (
          <span className="text-xs text-muted-text">
            {t('personaBible.updatedAt', { date: new Date(stored.bibleUpdatedAt).toLocaleString(locale === 'pt' ? 'pt-BR' : 'en-US') })}
          </span>
        ) : null}
      </div>
    </>
  );
}
