'use client';

import { useState } from 'react';
import { INPUT_CLASS, SpinnerIcon } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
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
import { InlineFieldError, SectionDivider } from '@/components/ui/form-field';
import { SelectField } from '@/components/ui/select';

const KIND_LABELS: Record<PersonaMemoryKind, TranslationKey> = {
  learning: 'personaMemory.kindLearning',
  decision: 'personaMemory.kindDecision',
  note: 'personaMemory.kindNote',
};

const KIND_BADGES: Record<PersonaMemoryKind, string> = {
  learning: 'bg-success/10 text-success',
  decision: 'bg-accent/10 text-accent',
  note: 'bg-line text-ink-soft',
};

export function PersonaMemorySection({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaMemoriesQuery(personaId);

  return (
    <section
      data-error-field="persona-memory"
      data-testid="persona-memory"
      className="rounded-2xl border border-line bg-card p-5 shadow-sm sm:p-6"
    >
      <SectionDivider label={t('personaMemory.sectionLabel')} />
      <div className="mt-4 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-ink">{t('personaMemory.title')}</h2>
          <p className="mt-1 text-xs leading-5 text-muted-text">{t('personaMemory.note')}</p>
        </div>
        {personaId === null ? (
          <p className="text-sm text-muted-text" data-testid="persona-memory-save-first">{t('personaMemory.saveFirst')}</p>
        ) : null}
        {personaId !== null && query.isPending ? (
          <p className="text-sm text-muted-text">{t('personaMemory.loading')}</p>
        ) : null}
        {query.isError ? (
          <div>
            <InlineFieldError message={t('personaMemory.loadError')} />
            <button
              type="button"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              className="mt-2 text-sm font-semibold text-accent underline-offset-2 hover:underline disabled:opacity-60"
            >
              {t('persona.tryAgain')}
            </button>
          </div>
        ) : null}
        {personaId !== null && query.isSuccess ? <PersonaMemoryBody personaId={personaId} list={query.data} /> : null}
      </div>
    </section>
  );
}

function errorMessage(error: Error, fallback: TranslationKey, t: ReturnType<typeof useI18n>['t']): string {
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
        onError: (failure) => setError(errorMessage(failure, 'personaMemory.errAdd', t)),
      },
    );
  };

  const handleChange = (memory: PersonaMemory, type: 'pin' | 'delete') => {
    setError(null);
    change.mutate(type === 'delete' ? { type, id: memory.id } : { type, id: memory.id, pinned: !memory.pinned }, {
      onError: (failure) => setError(errorMessage(failure, 'personaMemory.errChange', t)),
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
              options={PERSONA_MEMORY_KINDS.map((option) => ({ value: option, label: t(KIND_LABELS[option]) }))}
              onValueChange={(value) => setKind(value as PersonaMemoryKind)}
            />
          </div>
          <label className="block text-sm font-medium text-ink-soft">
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
          </label>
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
          <button
            type="button"
            onClick={handleAdd}
            disabled={add.isPending || trimmed.length === 0}
            data-testid="persona-memory-add"
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {add.isPending ? <SpinnerIcon /> : null}
            {t(add.isPending ? 'personaMemory.adding' : 'personaMemory.add')}
          </button>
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
        <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', KIND_BADGES[memory.kind])}>{t(KIND_LABELS[memory.kind])}</span>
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
