'use client';

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/select';
import { INPUT_CLASS, SECTION_LABEL_CLASS } from '@/lib/ui';
import { PROMPT_KINDS, USER_PROMPT_LIMITS, type PromptKind } from '@/lib/contracts/prompts';
import type { TranslationKey } from '@/lib/i18n';
import type { PromptDraft } from '@/lib/user-prompts-client';

export type UserPromptFormInitial = Omit<PromptDraft, 'kind'> & { kind: PromptKind | '' };

// Local-only destinations: a prompt can serve several agents, so the choice is
// never saved on the prompt. It only shows, in this section, how each selected
// agent would run the prompt while the user writes it.
export const PROMPT_TARGET_OPTIONS = ['gpt_remote_mcp', 'claude_code', 'muse_code', 'opencode', 'any_chat'] as const;

export type PromptTargetOption = (typeof PROMPT_TARGET_OPTIONS)[number];

export const PROMPT_KIND_LABEL_KEYS: Record<PromptKind, TranslationKey> = {
  script: 'userPrompts.kindScript',
  video: 'userPrompts.kindVideo',
  image: 'userPrompts.kindImage',
  general: 'userPrompts.kindGeneral',
};

export const PROMPT_TARGET_LABEL_KEYS: Record<PromptTargetOption, TranslationKey> = {
  gpt_remote_mcp: 'userPrompts.targetGptRemoteMcp',
  claude_code: 'userPrompts.targetClaudeCode',
  muse_code: 'userPrompts.targetMuseCode',
  opencode: 'userPrompts.targetOpencode',
  any_chat: 'userPrompts.targetAnyChat',
};

export const PROMPT_TARGET_HINT_KEYS: Record<PromptTargetOption, TranslationKey> = {
  gpt_remote_mcp: 'userPrompts.targetHintGptRemoteMcp',
  claude_code: 'userPrompts.targetHintClaudeCode',
  muse_code: 'userPrompts.targetHintMuseCode',
  opencode: 'userPrompts.targetHintOpencode',
  any_chat: 'userPrompts.targetHintAnyChat',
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
  const [targets, setTargets] = useState<PromptTargetOption[]>([]);
  const firstField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    firstField.current?.focus();
  }, []);
  const canSubmit = !pending && draft.title.trim().length > 0 && draft.prompt.trim().length > 0 && draft.kind !== '';

  const toggleTarget = (target: PromptTargetOption): void => {
    setTargets((current) => (current.includes(target) ? current.filter((entry) => entry !== target) : [...current, target]));
  };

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
        {PROMPT_TARGET_OPTIONS.map((target) => (
          <label key={target} className="flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              data-testid={`user-prompt-target-${target}`}
              checked={targets.includes(target)}
              onChange={() => toggleTarget(target)}
            />
            {t(PROMPT_TARGET_LABEL_KEYS[target])}
          </label>
        ))}
        {targets.map((target) => (
          <p
            key={target}
            role="note"
            data-testid={`user-prompt-target-hint-${target}`}
            className="rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink-soft"
          >
            {t(PROMPT_TARGET_HINT_KEYS[target])}
          </p>
        ))}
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
