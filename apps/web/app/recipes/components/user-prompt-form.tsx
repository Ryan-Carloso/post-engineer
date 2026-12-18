'use client';

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/select';
import { INPUT_CLASS, SECTION_LABEL_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { PROMPT_KINDS, USER_PROMPT_LIMITS, type PromptKind } from '@/lib/contracts/prompts';
import type { TranslationKey } from '@/lib/i18n';
import type { PromptDraft } from '@/lib/user-prompts-client';

export type UserPromptFormInitial = Omit<PromptDraft, 'kind'> & { kind: PromptKind | '' };

const PROMPT_TARGET_OPTIONS = ['gpt_remote_mcp', 'claude_code', 'muse_code', 'opencode', 'any_chat'] as const;

type PromptTargetOption = (typeof PROMPT_TARGET_OPTIONS)[number];

export const PROMPT_KIND_LABEL_KEYS: Record<PromptKind, TranslationKey> = {
  script: 'userPrompts.kindScript',
  video: 'userPrompts.kindVideo',
  image: 'userPrompts.kindImage',
  general: 'userPrompts.kindGeneral',
};

const PROMPT_TARGET_LABEL_KEYS: Record<PromptTargetOption, TranslationKey> = {
  gpt_remote_mcp: 'userPrompts.targetGptRemoteMcp',
  claude_code: 'userPrompts.targetClaudeCode',
  muse_code: 'userPrompts.targetMuseCode',
  opencode: 'userPrompts.targetOpencode',
  any_chat: 'userPrompts.targetAnyChat',
};

const PROMPT_TARGET_HINT_KEYS: Record<PromptTargetOption, TranslationKey> = {
  gpt_remote_mcp: 'userPrompts.targetHintGptRemoteMcp',
  claude_code: 'userPrompts.targetHintClaudeCode',
  muse_code: 'userPrompts.targetHintMuseCode',
  opencode: 'userPrompts.targetHintOpencode',
  any_chat: 'userPrompts.targetHintAnyChat',
};

const TARGET_ART: Record<PromptTargetOption, { tileClass: string; icon: React.ReactNode }> = {
  gpt_remote_mcp: {
    tileClass: 'bg-[linear-gradient(135deg,#10a37f,#0b6e57)]',
    icon: (
      <svg viewBox="0 0 24 24" className="size-9" fill="currentColor" aria-hidden="true">
        <path d="M12 2.5l2 5.6 5.6 2-5.6 2-2 5.6-2-5.6-5.6-2 5.6-2z" />
        <circle cx="18.5" cy="17.5" r="1.6" />
        <circle cx="5.5" cy="6.5" r="1.2" />
      </svg>
    ),
  },
  claude_code: {
    tileClass: 'bg-[linear-gradient(135deg,#d97757,#b3543a)]',
    icon: (
      <svg viewBox="0 0 24 24" className="size-9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <path d="M12 2.5v19M2.5 12h19M5.3 5.3l13.4 13.4M18.7 5.3L5.3 18.7" />
      </svg>
    ),
  },
  muse_code: {
    tileClass: 'bg-[linear-gradient(135deg,#171717,#404040)]',
    icon: (
      <svg viewBox="0 0 24 24" className="size-9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 6.5l5.5 5.5L4 17.5M12.5 19.5H20" />
      </svg>
    ),
  },
  opencode: {
    tileClass: 'bg-[linear-gradient(135deg,#2563eb,#1e3a8a)]',
    icon: (
      <svg viewBox="0 0 24 24" className="size-9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8.5 6L3 12l5.5 6M15.5 6L21 12l-5.5 6" />
      </svg>
    ),
  },
  any_chat: {
    tileClass: 'bg-[linear-gradient(135deg,#7c3aed,#4c1d95)]',
    icon: (
      <svg viewBox="0 0 24 24" className="size-9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 4H4a1.5 1.5 0 0 0-1.5 1.5v11A1.5 1.5 0 0 0 4 18h4l4.5 3.5v-3.5H20a1.5 1.5 0 0 0 1.5-1.5v-11A1.5 1.5 0 0 0 20 4z" />
        <path d="M7.5 9h9M7.5 12.5h5.5" />
      </svg>
    ),
  },
};

export interface UserPromptFormProps {
  mode: 'new' | 'edit';
  initial: UserPromptFormInitial;
  pending: boolean;
  errorMessage: string | null;
  onSubmit: (draft: PromptDraft) => void;
  onCancel: () => void;
}

export default function UserPromptForm({
  mode,
  initial,
  pending,
  errorMessage,
  onSubmit,
  onCancel,
}: UserPromptFormProps): React.ReactElement {
  const { t } = useI18n();
  const [draft, setDraft] = useState<UserPromptFormInitial>(initial);
  const [target, setTarget] = useState<PromptTargetOption | ''>('');
  const firstField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    firstField.current?.focus();
  }, []);
  const canSubmit = !pending && draft.title.trim().length > 0 && draft.prompt.trim().length > 0 && draft.kind !== '';


  const field =
    (name: keyof UserPromptFormInitial) =>
      (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
        setDraft((current) => ({ ...current, [name]: event.target.value }));
      };

  const submit = (event: React.FormEvent): void => {
    event.preventDefault();
    if (canSubmit && draft.kind !== '') onSubmit({ ...draft, kind: draft.kind });
  };

  return (
    <form
      onSubmit={submit}
      data-testid="user-prompt-form"
      className="flex flex-col gap-4 rounded-2xl border border-line bg-card p-4 sm:p-5"
    >
      <h3 className="text-base font-bold tracking-tight text-ink">
        {t(mode === 'new' ? 'userPrompts.formTitleNew' : 'userPrompts.formTitleEdit')}
      </h3>
      <label className="block">
        <span className={SECTION_LABEL_CLASS}>{t('userPrompts.titleLabel')}</span>
        <input
          ref={firstField}
          value={draft.title}
          onChange={field('title')}
          disabled={pending}
          maxLength={USER_PROMPT_LIMITS.title}
          className={INPUT_CLASS}
        />
      </label>
      <label className="block">
        <span className={SECTION_LABEL_CLASS}>{t('userPrompts.promptLabel')}</span>
        <textarea
          value={draft.prompt}
          onChange={field('prompt')}
          disabled={pending}
          maxLength={USER_PROMPT_LIMITS.prompt}
          rows={10}
          className={`${INPUT_CLASS} font-mono`}
        />
      </label>
      <label className="block">
        <span className={SECTION_LABEL_CLASS}>{t('userPrompts.kindLabel')}</span>
        <SelectField
          value={draft.kind === '' ? null : draft.kind}
          onValueChange={(value) => setDraft((current) => ({ ...current, kind: value as PromptKind }))}
          disabled={pending}
          placeholder={t('userPrompts.kindChoose')}
          data-testid="user-prompt-kind"
          aria-label={t('userPrompts.kindLabel')}
          options={PROMPT_KINDS.map((kind) => ({ value: kind, label: t(PROMPT_KIND_LABEL_KEYS[kind]) }))}
        />
      </label>
      <fieldset className="flex flex-col gap-2" disabled={pending}>
        <legend className={SECTION_LABEL_CLASS}>{t('userPrompts.targetLabel')}</legend>
        <p className="text-xs text-muted-text">{t('userPrompts.targetLocalNote')}</p>
        <div role="radiogroup" aria-label={t('userPrompts.targetLabel')} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {PROMPT_TARGET_OPTIONS.map((option) => {
            const selected = target === option;
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`user-prompt-target-${option}`}
                onClick={() => setTarget(option)}
                className={cn(
                  'overflow-hidden rounded-xl border text-left transition-all',
                  selected
                    ? 'border-brand ring-2 ring-brand'
                    : 'border-line hover:border-ink-soft hover:shadow-sm',
                )}
              >
                <span className={cn('flex h-16 items-center justify-center text-white sm:h-20', TARGET_ART[option].tileClass)}>
                  {TARGET_ART[option].icon}
                </span>
                <span className="block px-2.5 py-2 text-center text-xs font-semibold text-ink">{t(PROMPT_TARGET_LABEL_KEYS[option])}</span>
              </button>
            );
          })}
        </div>
        {target === '' ? null : (
          <div
            role="note"
            data-testid={`user-prompt-target-hint-${target}`}
            className="flex items-start gap-3 rounded-xl border border-line bg-surface px-3.5 py-3"
          >
            <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-lg text-white', TARGET_ART[target].tileClass)}>
              {TARGET_ART[target].icon}
            </span>
            <span className="text-sm text-ink-soft">{t(PROMPT_TARGET_HINT_KEYS[target])}</span>
          </div>
        )}
      </fieldset>
      <fieldset className="flex flex-col gap-2" disabled={pending}>
        <legend className={SECTION_LABEL_CLASS}>{t('userPrompts.visibilityLabel')}</legend>
        {(['private', 'public'] as const).map((visibility) => (
          <label key={visibility} className="flex items-center gap-2 text-sm text-ink">
            <input
              type="radio"
              name="user-prompt-visibility"
              value={visibility}
              checked={draft.visibility === visibility}
              onChange={() => setDraft((current) => ({ ...current, visibility }))}
            />
            {t(visibility === 'private' ? 'userPrompts.visibilityPrivate' : 'userPrompts.visibilityPublic')}
          </label>
        ))}
        {draft.visibility === 'public' ? (
          <p role="note" className="rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink-soft">
            {t('userPrompts.publicWarning')}
          </p>
        ) : null}
      </fieldset>
      {errorMessage === null ? null : (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorMessage}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={!canSubmit}
          className="rounded-lg bg-brand px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-brand/90 disabled:opacity-50"
        >
          {pending ? t('userPrompts.saving') : t('userPrompts.save')}
        </Button>
        <Button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="rounded-lg border border-line bg-card px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-ink"
        >
          {t('userPrompts.cancel')}
        </Button>
      </div>
    </form>
  );
}
