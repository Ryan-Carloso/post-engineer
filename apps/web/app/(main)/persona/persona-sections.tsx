'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { INPUT_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import {
  PersonaBibleSaveError,
  usePersonaBibleQuery,
  usePersonaBibleWriting,
  useSavePersonaBibleMutation,
  type PersonaBibleState,
} from '@/lib/persona-bible-api';
import {
  parsePersonaPersonalityMarkdown,
  renderPersonaPersonalityMarkdown,
} from '@/lib/contracts/persona-personality-markdown';
import { FieldLabel, InlineFieldError, SectionDivider } from '@/components/ui/form-field';
import { SectionHeader } from '@/components/ui/section-header';
import { Card } from '@/components/ui/card';
import { PersonaBibleHistory } from './persona-bible-history';
import { PersonaBibleProposals } from './persona-bible-proposals';
import { Button } from '@/components/ui/button';
import { ProgressCheck } from '@/components/motion/progress-check';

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

function SectionAction({ pending, done = false, disabled, testId, label, onClick }: { pending: boolean; done?: boolean; disabled: boolean; testId: string; label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="min-h-10 gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-ink hover:bg-accent-hover"
    >
      {pending || done ? <ProgressCheck state={pending ? 'pending' : 'done'} /> : null}
      {label}
    </Button>
  );
}

function saveFirstNotice(personaId: string | null, saveFirst: string, saveFirstTestId: string, loading: string, isPending: boolean) {
  if (personaId === null) return { text: saveFirst, testId: saveFirstTestId };
  return isPending ? { text: loading } : null;
}

type BibleStatus = { kind: 'idle' } | { kind: 'saved' } | { kind: 'error'; message: string };

export function PersonaBibleSection({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaBibleQuery(personaId);
  const mutation = useSavePersonaBibleMutation(personaId);
  const writing = usePersonaBibleWriting(personaId);
  const [status, setStatus] = useState<BibleStatus>({ kind: 'idle' });
  const [draftDirty, setDraftDirty] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);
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
        <PersonaBibleMarkdownEditor
          key={`${personaId}:${editorVersion}`}
          stored={query.data}
          mutation={mutation}
          writing={writing}
          status={status}
          onStatus={setStatus}
          onDirtyChange={setDraftDirty}
          onSaved={() => setEditorVersion((version) => version + 1)}
        />
      ) : null}
      {status.kind === 'error' ? <InlineFieldError message={status.message} /> : null}
      {personaId !== null && query.isSuccess ? <PersonaBibleHistory personaId={personaId} hasBible={query.data.bible !== null} draftDirty={draftDirty} /> : null}
      {personaId !== null && query.isSuccess ? <PersonaBibleProposals personaId={personaId} draftDirty={draftDirty} /> : null}
    </PersonaSection>
  );
}

interface PersonaBibleMarkdownEditorProps {
  stored: PersonaBibleState;
  mutation: ReturnType<typeof useSavePersonaBibleMutation>;
  writing: boolean;
  status: BibleStatus;
  onStatus: (status: BibleStatus) => void;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: () => void;
}

function PersonaBibleMarkdownEditor({ stored, mutation, writing, status, onStatus, onDirtyChange, onSaved }: PersonaBibleMarkdownEditorProps) {
  const { t, locale } = useI18n();
  const [initial, setInitial] = useState<string>(() => renderPersonaPersonalityMarkdown(stored.bible));
  const [text, setText] = useState<string>(initial);
  const disabled = writing;
  const dirty = text !== initial;

  // Adopt an external bible change (a rollback, or the server state after a
  // rollback that may have gone through) only while the draft is clean: a
  // dirty draft is the user's unsaved work and is never overwritten.
  useEffect(() => {
    const next = renderPersonaPersonalityMarkdown(stored.bible);
    if (next !== initial && text === initial) {
      setInitial(next);
      setText(next);
    }
  }, [stored.bible, initial, text]);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const handleSave = () => {
    const parsed = parsePersonaPersonalityMarkdown(text);
    if (!parsed.ok) {
      onStatus({ kind: 'error', message: t('personaBible.errInvalid', { detail: parsed.error }) });
      return;
    }
    onStatus({ kind: 'idle' });
    mutation.mutate(parsed.value, {
      onSuccess: () => {
        onSaved();
        onStatus({ kind: 'saved' });
      },
      onError: (error) => {
        const detail = error instanceof PersonaBibleSaveError && error.status === 400 ? error.detail : null;
        onStatus({ kind: 'error', message: detail === null ? t('personaBible.errSave') : t('personaBible.errInvalid', { detail }) });
      },
    });
  };

  return (
    <>
      <FieldLabel>
        {t('personaBible.markdownLabel')}
        <textarea
          className={cn(INPUT_CLASS, 'min-h-80 resize-y font-mono text-xs leading-5')}
          value={text}
          disabled={disabled}
          placeholder={t('personaBible.markdownPlaceholder')}
          data-testid="persona-bible-markdown"
          onChange={(event) => {
            setText(event.target.value);
            if (status.kind !== 'idle') onStatus({ kind: 'idle' });
          }}
        />
        <span className="mt-1 block text-xs font-normal text-muted-text">{t('personaBible.markdownHint')}</span>
      </FieldLabel>
      <div className="flex flex-wrap items-center gap-3">
        <SectionAction
          pending={mutation.isPending}
          done={status.kind === 'saved'}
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
