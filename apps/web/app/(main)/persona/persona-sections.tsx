'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { INPUT_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import {
  PersonaPersonalitySaveError,
  usePersonaPersonalityQuery,
  usePersonaPersonalityWriting,
  useSavePersonaPersonalityMutation,
  type PersonaPersonalityState,
  type SavePersonaPersonalityVariables,
} from '@/lib/persona-personality-api';
import { parsePersonaPersonalityMarkdown } from '@/lib/contracts/persona-personality-markdown';
import { ListExperimentTestsResponseSchema } from '@/lib/contracts/experiment-tests';
import { usePersonaMemoriesQuery } from '@/lib/persona-memory-api';
import { usePersonaStore } from '@/lib/store';
import { usePersonaIdentityCardQuery, usePersonaIdentityCardVersionsQuery, useRollbackPersonaIdentityCardMutation } from '@/lib/persona-identity-card-api';
import { cardToText, sameIdentityCardText } from '@/lib/persona-identity-card-form';
import { IDENTITY_CARD_MAX_BYTES } from '@/lib/contracts/persona-identity-card';
import { FieldHint, FieldLabel, InlineFieldError, SectionDivider } from '@/components/ui/form-field';
import { SectionHeader } from '@/components/ui/section-header';
import { Card } from '@/components/ui/card';
import { PersonaMemoryBody, SectionAction } from './persona-memory-body';
import { PersonaPersonalityHistory } from './persona-personality-history';
import { PersonaPersonalityProposals } from './persona-personality-proposals';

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

function saveFirstNotice(personaId: string | null, saveFirst: string, saveFirstTestId: string, loading: string, isPending: boolean) {
  if (personaId === null) return { text: saveFirst, testId: saveFirstTestId };
  return isPending ? { text: loading } : null;
}

type PersonalityStatus = { kind: 'idle' } | { kind: 'saved' } | { kind: 'error'; message: string };

type PersonalityTab = 'personality' | 'tests' | 'versions';

const PERSONALITY_TABS: readonly PersonalityTab[] = ['personality', 'tests', 'versions'];

function usePersonaExperimentTests(personaId: string | null) {
  return useQuery({
    queryKey: ['persona-experiment-tests', personaId],
    queryFn: async () => {
      if (personaId === null) throw new Error('personaId is required.');
      const response = await fetch(`/api/experiments/tests?personaId=${encodeURIComponent(personaId)}`);
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(`Experiment tests request failed with status ${response.status}`);
      const parsed = ListExperimentTestsResponseSchema.safeParse(body);
      if (!parsed.success) throw new Error('Experiment tests request returned an unexpected payload.');
      return parsed.data.tests;
    },
    enabled: personaId !== null,
    staleTime: 30_000,
  });
}

function PersonaPersonalityTabs({ tab, onTabChange }: { tab: PersonalityTab; onTabChange: (tab: PersonalityTab) => void }) {
  const { t } = useI18n();
  return (
    <div role="tablist" className="flex gap-1 border-b border-line" data-testid="persona-personality-tabs">
      {PERSONALITY_TABS.map((item) => (
        <button
          key={item}
          type="button"
          role="tab"
          aria-selected={tab === item}
          data-testid={`persona-personality-tab-${item}`}
          onClick={() => onTabChange(item)}
          className={cn(
            'px-3 py-2 text-sm font-medium',
            tab === item ? 'border-b-2 border-accent text-ink' : 'text-muted-text hover:text-ink',
          )}
        >
          {t(`personaPersonality.tab_${item}` as TranslationKey)}
        </button>
      ))}
    </div>
  );
}

function PersonaPersonalityTestsPanel({ personaId, tests }: { personaId: string | null; tests: ReturnType<typeof usePersonaExperimentTests> }) {
  const { t } = useI18n();
  return (
    <div className="space-y-2" data-testid="persona-personality-tests">
      {personaId !== null && tests.isPending ? <p className="text-sm text-muted-text">{t('personaPersonality.testsLoading')}</p> : null}
      {tests.isError ? <InlineFieldError message={t('personaPersonality.testsLoadError')} /> : null}
      {tests.data !== undefined && tests.data.length === 0 ? <p className="text-sm text-muted-text">{t('personaPersonality.testsEmpty')}</p> : null}
      {tests.data?.map((test) => (
        <div key={test.id} className="rounded-xl border border-line p-3 text-sm" data-testid={`persona-personality-test-${test.id}`}>
          <p className="font-semibold text-ink">{test.hypothesis}</p>
          <p className="text-xs text-muted-text">{test.variable} · {test.status}{test.result === null ? '' : ` · ${test.result.label}`}</p>
        </div>
      ))}
    </div>
  );
}

export function PersonaPersonalitySection({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaPersonalityQuery(personaId);
  const tests = usePersonaExperimentTests(personaId);
  const mutation = useSavePersonaPersonalityMutation(personaId);
  const writing = usePersonaPersonalityWriting(personaId);
  const [tab, setTab] = useState<PersonalityTab>('personality');
  const [status, setStatus] = useState<PersonalityStatus>({ kind: 'idle' });
  const [draftDirty, setDraftDirty] = useState(false);
  const reloadAfterConflict = async (): Promise<PersonaPersonalityState | null> => {
    const result = await query.refetch();
    return result.isSuccess ? result.data : null;
  };
  const notice = saveFirstNotice(personaId, t('personaPersonality.saveFirst'), 'persona-personality-save-first', t('personaPersonality.loading'), query.isPending);
  return (
    <PersonaSection
      testId="persona-personality"
      errorField="persona-personality"
      label={t('personaPersonality.sectionLabel')}
      title={t('personaPersonality.title')}
      description={t('personaPersonality.note')}
      notice={notice}
      loadError={query.isError ? t('personaPersonality.loadError') : null}
      onRetry={() => void query.refetch()}
      retrying={query.isFetching}
    >
      <PersonaPersonalityTabs tab={tab} onTabChange={setTab} />
      {personaId !== null && query.isSuccess ? (
        <div hidden={tab !== 'personality'} className="space-y-4">
          <PersonaPersonalityMarkdownEditor
            key={personaId}
            stored={query.data}
            mutation={mutation}
            writing={writing}
            status={status}
            onStatus={setStatus}
            onDirtyChange={setDraftDirty}
            onReloadAfterConflict={reloadAfterConflict}
          />
        </div>
      ) : null}
      {tab === 'personality' ? (
        <>
          {status.kind === 'error' ? <InlineFieldError message={status.message} /> : null}
          {personaId !== null && query.isSuccess ? <PersonaPersonalityProposals personaId={personaId} draftDirty={draftDirty} /> : null}
        </>
      ) : null}
      {tab === 'tests' ? <PersonaPersonalityTestsPanel personaId={personaId} tests={tests} /> : null}
      {tab === 'versions' && personaId !== null && query.isSuccess ? (
        <PersonaPersonalityHistory personaId={personaId} hasPersonality={query.data.version !== null} draftDirty={draftDirty} />
      ) : null}
    </PersonaSection>
  );
}

interface PersonaPersonalityMarkdownEditorProps {
  stored: PersonaPersonalityState;
  mutation: ReturnType<typeof useSavePersonaPersonalityMutation>;
  writing: boolean;
  status: PersonalityStatus;
  onStatus: (status: PersonalityStatus) => void;
  onDirtyChange: (dirty: boolean) => void;
  onReloadAfterConflict: () => Promise<PersonaPersonalityState | null>;
}

function PersonaPersonalityMarkdownEditor({ stored, mutation, writing, status, onStatus, onDirtyChange, onReloadAfterConflict }: PersonaPersonalityMarkdownEditorProps) {
  const { t, locale } = useI18n();
  const [initial, setInitial] = useState<string>(stored.markdown);
  const [baseVersion, setBaseVersion] = useState<number | null>(stored.version);
  const [text, setText] = useState<string>(initial);
  const pendingSave = useRef<SavePersonaPersonalityVariables | null>(null);
  const disabled = writing;
  const dirty = text !== initial;

  if (!dirty && (stored.markdown !== initial || stored.version !== baseVersion)) {
    setInitial(stored.markdown);
    setBaseVersion(stored.version);
    setText(stored.markdown);
  }

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const handleConflictReload = async () => {
    const fresh = await onReloadAfterConflict();
    if (fresh === null) return;
    setInitial(fresh.markdown);
    setBaseVersion(fresh.version);
  };

  const handleSave = () => {
    const parsed = parsePersonaPersonalityMarkdown(text);
    if (!parsed.ok) {
      onStatus({ kind: 'error', message: t('personaPersonality.errInvalid', { detail: parsed.error }) });
      return;
    }
    onStatus({ kind: 'idle' });
    const pending = pendingSave.current;
    const variables: SavePersonaPersonalityVariables =
      pending !== null && pending.markdown === text && pending.expectedVersion === baseVersion
        ? pending
        : { markdown: text, expectedVersion: baseVersion, writeId: crypto.randomUUID() };
    pendingSave.current = variables;
    mutation.mutate(variables, {
      onSuccess: (saved) => {
        pendingSave.current = null;
        setInitial(saved.markdown);
        setBaseVersion(saved.version);
        setText(saved.markdown);
        onStatus({ kind: 'saved' });
      },
      onError: (error) => {
        if (error instanceof PersonaPersonalitySaveError && error.code === 'PERSONALITY_VERSION_CONFLICT') {
          onStatus({ kind: 'error', message: t('personaPersonality.errConflict') });
          void handleConflictReload();
          return;
        }
        const detail = error instanceof PersonaPersonalitySaveError && error.status === 400 ? error.detail : null;
        onStatus({ kind: 'error', message: detail === null ? t('personaPersonality.errSave') : t('personaPersonality.errInvalid', { detail }) });
      },
    });
  };

  return (
    <>
      <FieldLabel>
        {t('personaPersonality.markdownLabel')}
        <textarea
          className={cn(INPUT_CLASS, 'min-h-80 resize-y font-mono text-xs leading-5')}
          value={text}
          disabled={disabled}
          placeholder={t('personaPersonality.markdownPlaceholder')}
          data-testid="persona-personality-markdown"
          onChange={(event) => {
            setText(event.target.value);
            if (status.kind !== 'idle') onStatus({ kind: 'idle' });
          }}
        />
        <span className="mt-1 block text-xs font-normal text-muted-text">{t('personaPersonality.markdownHint')}</span>
      </FieldLabel>
      <div className="flex flex-wrap items-center gap-3">
        <SectionAction
          pending={mutation.isPending}
          disabled={disabled}
          testId="persona-personality-save"
          label={t(mutation.isPending ? 'personaPersonality.saving' : 'personaPersonality.save')}
          onClick={handleSave}
        />
        {status.kind === 'saved' ? (
          <span role="status" className="text-sm text-success" data-testid="persona-personality-saved">{t('personaPersonality.saved')}</span>
        ) : null}
        {status.kind !== 'saved' && stored.updatedAt !== null ? (
          <span className="text-xs text-muted-text">
            {t('personaPersonality.updatedAt', { date: new Date(stored.updatedAt).toLocaleString(locale === 'pt' ? 'pt-BR' : 'en-US') })}
          </span>
        ) : null}
      </div>
    </>
  );
}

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

export function PersonaIdentityCardSection({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaIdentityCardQuery(personaId);
  const text = usePersonaStore((s) => s.identityCardDraft);
  const loadedText = usePersonaStore((s) => s.identityCardLoaded);
  const isSubmitting = usePersonaStore((s) => s.isSubmitting);
  const storedText = query.isSuccess ? cardToText(query.data) : null;
  const draftDirty = !sameIdentityCardText(text, loadedText);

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
      {personaId === null ? null : <IdentityCardHistory personaId={personaId} draftDirty={draftDirty} />}
    </PersonaSection>
  );
}

const IDENTITY_CARD_AUTHOR_KEYS: Record<'owner' | 'agent' | 'migration', TranslationKey> = {
  owner: 'identityCard.historyAuthorOwner',
  agent: 'identityCard.historyAuthorAgent',
  migration: 'identityCard.historyAuthorMigration',
};

function IdentityCardHistory({ personaId, draftDirty }: { personaId: string; draftDirty: boolean }) {
  const { t, locale } = useI18n();
  const query = usePersonaIdentityCardVersionsQuery(personaId);
  const rollback = useRollbackPersonaIdentityCardMutation(personaId);
  const [failed, setFailed] = useState(false);
  const restorable = query.data !== undefined && query.data.some((version) => version.card !== null);
  return (
    <div className="space-y-2 border-t border-line pt-4" data-testid="identity-card-history">
      <h3 className="text-sm font-semibold text-ink">{t('identityCard.historyTitle')}</h3>
      {query.isPending ? <p className="text-sm text-muted-text">{t('identityCard.historyLoading')}</p> : null}
      {query.isError ? <InlineFieldError message={t('identityCard.historyLoadError')} /> : null}
      {query.data !== undefined && query.data.length === 0 ? <p className="text-sm text-muted-text">{t('identityCard.historyEmpty')}</p> : null}
      {draftDirty && restorable ? (
        <p className="text-xs text-muted-text" data-testid="identity-card-history-dirty">{t('identityCard.historyDirtyHint')}</p>
      ) : null}
      {query.data?.map((version) => (
        <div key={version.version} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2 text-xs" data-testid={`identity-card-version-${version.version}`}>
          <span className="text-ink">
            {t('identityCard.historyVersion', { version: String(version.version) })} · {t(IDENTITY_CARD_AUTHOR_KEYS[version.author])} ·{' '}
            {new Date(version.createdAt).toLocaleDateString(locale === 'pt' ? 'pt-BR' : 'en-US')} ·{' '}
            {version.card === null ? t('identityCard.historyCleared') : cardToText(version.card).slice(0, 160)}
          </span>
          {version.card === null ? null : (
            <button
              type="button"
              disabled={rollback.isPending || draftDirty}
              data-testid={`identity-card-rollback-${version.version}`}
              onClick={() => {
                if (draftDirty) return;
                setFailed(false);
                rollback.mutate(version.version, { onError: () => setFailed(true) });
              }}
              className="text-xs font-semibold text-accent underline-offset-2 hover:underline disabled:opacity-60"
            >
              {t(rollback.isPending ? 'identityCard.rollbackPending' : 'identityCard.rollback')}
            </button>
          )}
        </div>
      ))}
      {failed ? <InlineFieldError message={t('identityCard.rollbackError')} /> : null}
    </div>
  );
}
