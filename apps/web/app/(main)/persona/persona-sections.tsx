'use client';

import { useEffect, useState, type ReactNode } from 'react';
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
  usePersonaBibleWriting,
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
import {
  PERSONA_MEMORY_CONTENT_MAX_LENGTH,
  PERSONA_MEMORY_KINDS,
  PERSONA_MEMORY_MAX_PER_PERSONA,
  type PersonaMemory,
  type PersonaMemoryKind,
} from '@/lib/contracts/persona-memory';
import {
  PersonaMemoryError,
  useAddPersonaMemoryMutation,
  useChangePersonaMemoryMutation,
  usePersonaMemoriesQuery,
  type PersonaMemoryList,
} from '@/lib/persona-memory-api';
import { usePersonaStore } from '@/lib/store';
import { usePersonaIdentityCardQuery } from '@/lib/persona-identity-card-api';
import { cardToText } from '@/lib/persona-identity-card-form';
import { IDENTITY_CARD_MAX_BYTES } from '@/lib/contracts/persona-identity-card';
import { FieldHint, FieldLabel, InlineFieldError, SectionDivider } from '@/components/ui/form-field';
import { SelectField } from '@/components/ui/select';
import { SectionHeader } from '@/components/ui/section-header';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { PersonaBibleHistory } from './persona-bible-history';
import { PersonaBibleProposals } from './persona-bible-proposals';

interface PersonaSectionProps {
  testId: string;
  errorField: string;
  label: string;
  title: string;
  description: string;
  header?: ReactNode;
  notice: { text: string; testId?: string } | null;
  loadError: string | null;
  onRetry: () => void;
  retrying: boolean;
  children?: ReactNode;
}

function PersonaSection({ testId, errorField, label, title, description, header, notice, loadError, onRetry, retrying, children }: PersonaSectionProps) {
  const { t } = useI18n();
  return (
    <Card as="section" data-error-field={errorField} data-testid={testId}>
      <SectionDivider label={label} />
      <div className="mt-4 space-y-4">
        <SectionHeader title={title} description={description}>{header}</SectionHeader>
        {notice !== null ? <p className="text-sm text-muted-text" data-testid={notice.testId}>{notice.text}</p> : null}
        {loadError !== null ? (
          <div>
            <InlineFieldError message={loadError} />
            <button
              type="button"
              onClick={onRetry}
              disabled={retrying}
              className="mt-2 text-sm font-semibold text-accent underline-offset-2 hover:underline disabled:opacity-60"
            >
              {t('persona.tryAgain')}
            </button>
          </div>
        ) : null}
        {children}
      </div>
    </Card>
  );
}

function SectionAction({ pending, disabled, testId, label, onClick }: { pending: boolean; disabled: boolean; testId: string; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
    >
      {pending ? <SpinnerIcon /> : null}
      {label}
    </button>
  );
}

function saveFirstNotice(personaId: string | null, saveFirst: string, saveFirstTestId: string, loading: string, isPending: boolean) {
  if (personaId === null) return { text: saveFirst, testId: saveFirstTestId };
  return isPending ? { text: loading } : null;
}

type BibleStatus = { kind: 'idle' } | { kind: 'saved' } | { kind: 'error'; message: string };

const BIBLE_PLACEHOLDERS: Partial<Record<keyof PersonaBibleDraft, TranslationKey>> = {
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
  const writing = usePersonaBibleWriting(personaId);
  const [status, setStatus] = useState<BibleStatus>({ kind: 'idle' });
  const [draftDirty, setDraftDirty] = useState(false);
  const notice = saveFirstNotice(personaId, t('personaBible.saveFirst'), 'persona-bible-save-first', t('personaBible.loading'), query.isPending);
  return (
    <PersonaSection
      testId="persona-bible"
      errorField="persona-bible"
      label={t('personaBible.sectionLabel')}
      title={t('personaBible.title')}
      description={t('personaBible.note')}
      notice={notice}
      loadError={query.isError ? t('personaBible.loadError') : null}
      onRetry={() => void query.refetch()}
      retrying={query.isFetching}
    >
      {personaId !== null && query.isSuccess ? (
        <PersonaBibleForm
          key={query.dataUpdatedAt}
          stored={query.data}
          mutation={mutation}
          writing={writing}
          status={status}
          onStatus={setStatus}
          onDirtyChange={setDraftDirty}
        />
      ) : null}
      {status.kind === 'error' ? <InlineFieldError message={status.message} /> : null}
      {personaId !== null && query.isSuccess ? <PersonaBibleHistory personaId={personaId} hasBible={query.data.bible !== null} draftDirty={draftDirty} /> : null}
      {personaId !== null && query.isSuccess ? <PersonaBibleProposals personaId={personaId} draftDirty={draftDirty} /> : null}
    </PersonaSection>
  );
}

interface PersonaBibleFormProps {
  stored: PersonaBibleState;
  mutation: ReturnType<typeof useSavePersonaBibleMutation>;
  writing: boolean;
  status: BibleStatus;
  onStatus: (status: BibleStatus) => void;
  onDirtyChange: (dirty: boolean) => void;
}

function PersonaBibleForm({ stored, mutation, writing, status, onStatus, onDirtyChange }: PersonaBibleFormProps) {
  const { t, locale } = useI18n();
  const [initial] = useState<PersonaBibleDraft>(() => bibleToDraft(stored.bible));
  const [draft, setDraft] = useState<PersonaBibleDraft>(initial);
  const disabled = writing;
  const dirty = PERSONA_BIBLE_FIELD_ORDER.some((field) => draft[field] !== initial[field]);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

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
          const placeholder = BIBLE_PLACEHOLDERS[field];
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
        <SectionAction
          pending={mutation.isPending}
          disabled={disabled}
          testId="persona-bible-save"
          label={t(mutation.isPending ? 'personaBible.saving' : 'personaBible.save')}
          onClick={handleSave}
        />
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

const MEMORY_KIND_LABELS: Record<PersonaMemoryKind, TranslationKey> = {
  learning: 'personaMemory.kindLearning',
  decision: 'personaMemory.kindDecision',
  note: 'personaMemory.kindNote',
};

const MEMORY_KIND_BADGE_VARIANTS: Record<PersonaMemoryKind, 'success' | 'accent' | 'muted'> = {
  learning: 'success',
  decision: 'accent',
  note: 'muted',
};

export function PersonaMemorySection({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaMemoriesQuery(personaId);
  const notice = saveFirstNotice(personaId, t('personaMemory.saveFirst'), 'persona-memory-save-first', t('personaMemory.loading'), query.isPending);
  return (
    <PersonaSection
      testId="persona-memory"
      errorField="persona-memory"
      label={t('personaMemory.sectionLabel')}
      title={t('personaMemory.title')}
      description={t('personaMemory.note')}
      notice={notice}
      loadError={query.isError ? t('personaMemory.loadError') : null}
      onRetry={() => void query.refetch()}
      retrying={query.isFetching}
    >
      {personaId !== null && query.isSuccess ? <PersonaMemoryBody personaId={personaId} list={query.data} /> : null}
    </PersonaSection>
  );
}

function memoryErrorMessage(error: Error, fallback: TranslationKey, t: ReturnType<typeof useI18n>['t']): string {
  if (error instanceof PersonaMemoryError) {
    if (error.code === 'PERSONA_MEMORY_LIMIT_REACHED') return t('personaMemory.errLimit', { max: PERSONA_MEMORY_MAX_PER_PERSONA });
    if (error.status === 400 && error.detail !== null) return t('personaMemory.errInvalid', { detail: error.detail });
  }
  return t(fallback);
}

function PersonaMemoryBody({ personaId, list }: { personaId: string; list: PersonaMemoryList }) {
  const { t } = useI18n();
  const add = useAddPersonaMemoryMutation(personaId);
  const change = useChangePersonaMemoryMutation(personaId);
  const [kind, setKind] = useState<PersonaMemoryKind>('learning');
  const [content, setContent] = useState('');
  const [pinned, setPinned] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = content.trim();

  const handleAdd = () => {
    if (trimmed.length === 0) return;
    setError(null);
    add.mutate(
      { kind, content: trimmed, pinned },
      {
        onSuccess: () => {
          setContent('');
          setPinned(false);
        },
        onError: (failure) => setError(memoryErrorMessage(failure, 'personaMemory.errAdd', t)),
      },
    );
  };

  const handleChange = (memory: PersonaMemory, type: 'pin' | 'delete') => {
    setError(null);
    change.mutate(type === 'delete' ? { type, id: memory.id } : { type, id: memory.id, pinned: !memory.pinned }, {
      onError: (failure) => setError(memoryErrorMessage(failure, 'personaMemory.errChange', t)),
    });
  };

  return (
    <>
      <div className="space-y-3 rounded-xl border border-line p-4">
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <div className="block text-sm font-medium text-ink-soft">
            <span>{t('personaMemory.kindLabel')}</span>
            <SelectField
              className="mt-1"
              value={kind}
              disabled={add.isPending}
              aria-label={t('personaMemory.kindLabel')}
              data-testid="persona-memory-kind"
              options={PERSONA_MEMORY_KINDS.map((option) => ({ value: option, label: t(MEMORY_KIND_LABELS[option]) }))}
              onValueChange={(value) => setKind(value as PersonaMemoryKind)}
            />
          </div>
          <FieldLabel>
            {t('personaMemory.contentLabel')}
            <textarea
              className={cn(INPUT_CLASS, 'min-h-20 resize-y text-sm leading-5')}
              maxLength={PERSONA_MEMORY_CONTENT_MAX_LENGTH}
              value={content}
              disabled={add.isPending}
              placeholder={t('personaMemory.contentPlaceholder')}
              data-testid="persona-memory-content"
              onChange={(event) => setContent(event.target.value)}
            />
          </FieldLabel>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-sm text-ink-soft">
            <input
              type="checkbox"
              checked={pinned}
              disabled={add.isPending}
              data-testid="persona-memory-pinned"
              onChange={(event) => setPinned(event.target.checked)}
            />
            {t('personaMemory.pinLabel')}
          </label>
          <SectionAction
            pending={add.isPending}
            disabled={add.isPending || trimmed.length === 0}
            testId="persona-memory-add"
            label={t(add.isPending ? 'personaMemory.adding' : 'personaMemory.add')}
            onClick={handleAdd}
          />
          <span className="text-xs text-muted-text" data-testid="persona-memory-count">
            {t('personaMemory.count', { count: list.total, max: PERSONA_MEMORY_MAX_PER_PERSONA })}
          </span>
        </div>
      </div>
      {error !== null ? <InlineFieldError message={error} /> : null}
      {list.memories.length === 0 ? (
        <p className="text-sm text-muted-text" data-testid="persona-memory-empty">{t('personaMemory.empty')}</p>
      ) : (
        <ul className="space-y-2" data-testid="persona-memory-list">
          {list.memories.map((memory) => (
            <PersonaMemoryItem
              key={memory.id}
              memory={memory}
              busy={change.isPending}
              onPin={() => handleChange(memory, 'pin')}
              onDelete={() => handleChange(memory, 'delete')}
            />
          ))}
        </ul>
      )}
    </>
  );
}

interface PersonaMemoryItemProps {
  memory: PersonaMemory;
  busy: boolean;
  onPin: () => void;
  onDelete: () => void;
}

function PersonaMemoryItem({ memory, busy, onPin, onDelete }: PersonaMemoryItemProps) {
  const { t, locale } = useI18n();
  const date = new Date(memory.createdAt).toLocaleDateString(locale === 'pt' ? 'pt-BR' : 'en-US');
  return (
    <li className="rounded-xl border border-line p-3" data-testid={`persona-memory-item-${memory.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={MEMORY_KIND_BADGE_VARIANTS[memory.kind]}>{t(MEMORY_KIND_LABELS[memory.kind])}</Badge>
        {memory.pinned ? <span className="text-xs font-semibold text-accent">{t('personaMemory.pinned')}</span> : null}
        <span className="text-xs text-muted-text">{t('personaMemory.meta', { source: memory.source, date })}</span>
      </div>
      <p className="mt-2 text-sm leading-5 whitespace-pre-line text-ink">{memory.content}</p>
      <div className="mt-2 flex gap-4">
        <button
          type="button"
          onClick={onPin}
          disabled={busy}
          data-testid={`persona-memory-pin-${memory.id}`}
          className="text-xs font-semibold text-accent underline-offset-2 hover:underline disabled:opacity-60"
        >
          {t(memory.pinned ? 'personaMemory.unpin' : 'personaMemory.pin')}
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={busy}
          data-testid={`persona-memory-delete-${memory.id}`}
          className="text-xs font-semibold text-destructive underline-offset-2 hover:underline disabled:opacity-60"
        >
          {t('personaMemory.delete')}
        </button>
      </div>
    </li>
  );
}

export function PersonaIdentityCardSection({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaIdentityCardQuery(personaId);
  const text = usePersonaStore((s) => s.identityCardDraft);
  const isSubmitting = usePersonaStore((s) => s.isSubmitting);
  const storedText = query.isSuccess ? cardToText(query.data) : null;

  useEffect(() => {
    usePersonaStore.getState().resetIdentityCard();
  }, [personaId]);

  useEffect(() => {
    if (!query.isSuccess) return;
    usePersonaStore.getState().applyServerIdentityCard(cardToText(query.data));
  }, [personaId, query.isSuccess, query.dataUpdatedAt, query.data]);

  const disabled = isSubmitting || (personaId !== null && storedText === null && !query.isError) || query.isError;
  const notice = personaId !== null && storedText === null && !query.isError ? { text: t('identityCard.loading') } : null;
  return (
    <PersonaSection
      testId="persona-identity-card"
      errorField="identity-card"
      label={t('identityCard.sectionLabel')}
      title={t('identityCard.title')}
      description={t('identityCard.note')}
      header={(
        <>
          <p className="mt-2 text-xs leading-5 text-muted-text" data-testid="identity-card-consent">
            {t('identityCard.consent')}
          </p>
          <p className="mt-2 text-xs leading-5 text-muted-text">{t('identityCard.limitHint')}</p>
        </>
      )}
      notice={notice}
      loadError={query.isError ? t('identityCard.loadError') : null}
      onRetry={() => void query.refetch()}
      retrying={query.isFetching}
    >
      <FieldLabel>
        {t('identityCard.descriptionLabel')}
        <textarea
          className={cn(INPUT_CLASS, 'min-h-44 resize-y font-mono text-xs leading-5')}
          maxLength={IDENTITY_CARD_MAX_BYTES}
          value={text}
          disabled={disabled}
          placeholder={t('identityCard.descriptionPlaceholder')}
          data-testid="identity-card-text"
          onChange={(event) => usePersonaStore.getState().setIdentityCardText(event.target.value)}
        />
      </FieldLabel>
      <FieldHint className="mt-0">{t('identityCard.descriptionHint')}</FieldHint>
    </PersonaSection>
  );
}
