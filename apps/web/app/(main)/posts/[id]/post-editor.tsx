'use client';

import { useState } from 'react';
import { RotateCcw, TriangleAlert } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FieldHint } from '@/components/ui/form-field';
import { useUpdateSlotMutation } from '@/lib/api';
import { useRetrySlotMutation } from '@/lib/api-approval';
import { useUpdateFirstCommentMutation } from '@/lib/api-first-comment';
import { FIRST_COMMENT_MAX_LENGTH } from '@/lib/contracts/first-comment';
import { COMMENT_PROVIDERS } from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import { DESCRIPTION_MAX_LENGTH } from '@/lib/post-composer/compose';
import { PROVIDER_LABELS } from '@/lib/account-options';

export type EditField = 'title' | 'description' | 'firstComment';

export interface EditableSlot {
  id: string;
  status: string;
  title: string | null;
  description: string | null;
  firstComment: string | null;
  error: string | null;
  retry: 'available' | 'media_expired' | null;
}

const EMPTY_PROVIDERS: readonly string[] = [];

function failureField(slot: EditableSlot, firstCommentRequired: boolean): EditField | null {
  if (slot.status !== 'failed') return null;
  const error = slot.error === null ? '' : slot.error.toLowerCase();
  if (error.includes('description') || error.includes('descrição')) return 'description';
  if (error.includes('first comment') || error.includes('primeiro comentário')) return 'firstComment';
  if (error.includes('title') || error.includes('título')) return 'title';
  if (slot.description === null || slot.description.trim() === '') return 'description';
  if (slot.title === null || slot.title.trim() === '') return 'title';
  if (firstCommentRequired && (slot.firstComment === null || slot.firstComment.trim() === '')) {
    return 'firstComment';
  }
  return null;
}

export function markedFailureField(slot: EditableSlot, providers: readonly string[]): EditField | null {
  const firstCommentRequired = providers.some((provider) =>
    (COMMENT_PROVIDERS as readonly string[]).includes(provider),
  );
  return failureField(slot, firstCommentRequired);
}

function mutateAsync<TVars>(
  mutate: (vars: TVars, options: { onSuccess: () => void; onError: () => void }) => void,
  vars: TVars,
): Promise<void> {
  return new Promise((resolve, reject) => {
    mutate(vars, { onSuccess: resolve, onError: () => reject(new Error('save failed')) });
  });
}

const FIELD_LABEL_KEYS = {
  title: 'posts.titleLabel',
  description: 'posts.descriptionLabel',
  firstComment: 'posts.firstCommentLabel',
} as const;

const FIELD_REQUIRED_KEYS = {
  title: 'posts.editTitleRequired',
  description: 'posts.editDescriptionRequired',
  firstComment: 'posts.firstCommentRequired',
} as const;

const FIELD_FAILED_CAUSE_KEYS = {
  title: 'posts.editTitleFailedCause',
  description: 'posts.editDescriptionFailedCause',
  firstComment: 'posts.editFirstCommentFailedCause',
} as const;

const FAILED_BANNER_KEYS = {
  title: 'posts.editFailedTitleEmpty',
  description: 'posts.editFailedDescriptionEmpty',
  firstComment: 'posts.editFailedFirstCommentEmpty',
} as const;


const EditorField = ({
  field,
  value,
  dirty,
  invalid,
  marked,
  rows,
  maxLength,
  placeholder,
  hint,
  first = false,
  onChange,
}: {
  field: EditField;
  value: string;
  dirty: boolean;
  invalid: boolean;
  marked: boolean;
  rows: number;
  maxLength?: number;
  placeholder?: string;
  hint?: string;
  first?: boolean;
  onChange: (value: string) => void;
}) => {
  const { t } = useI18n();
  const fieldId = field === 'firstComment' ? 'slot-first-comment' : `slot-${field}`;
  const errorId = `${fieldId}-error`;
  let errorText = t(FIELD_REQUIRED_KEYS[field]);
  if (marked) errorText = value.trim() === '' ? t(FIELD_FAILED_CAUSE_KEYS[field]) : t('posts.editFieldFailedCause');
  return (
    <section className={first ? undefined : 'mt-6'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={fieldId}
          className={`text-xs font-semibold ${invalid ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {t(FIELD_LABEL_KEYS[field])}
          {dirty && <span aria-hidden className="ml-2 inline-block size-2 rounded-full bg-amber-400" />}
        </label>
        {dirty && (
          <span className="text-xs font-semibold text-amber-400">{t('posts.editFieldChanged')}</span>
        )}
      </div>
      <textarea
        id={fieldId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        className={`mt-2 w-full rounded-xl border bg-card px-3 py-2 text-sm text-primary focus:outline-none ${
          invalid
            ? 'border-destructive focus:border-destructive'
            : 'border-input focus:border-sky-400'
        }`}
      />
      {hint !== undefined && <FieldHint>{hint}</FieldHint>}
      {invalid && (
        <p id={errorId} className="mt-1 text-xs font-semibold text-destructive">
          {errorText}
        </p>
      )}
    </section>
  );
};


function originalDrafts(slot: EditableSlot): Record<EditField, string> {
  const title = slot.title === null ? '' : slot.title;
  const description = slot.description === null ? '' : slot.description;
  const firstComment = slot.firstComment === null ? '' : slot.firstComment;
  return { title, description, firstComment };
}

function editorState(
  slot: EditableSlot,
  providers: readonly string[],
  drafts: Record<EditField, string>,
  saving: boolean,
) {
  const firstCommentRequired = providers.some((provider) =>
    (COMMENT_PROVIDERS as readonly string[]).includes(provider),
  );
  const originals = originalDrafts(slot);
  const required: Record<EditField, boolean> = {
    title: true,
    description: true,
    firstComment: firstCommentRequired,
  };
  const dirty: Record<EditField, boolean> = {
    title: drafts.title.trim() !== originals.title.trim(),
    description: drafts.description.trim() !== originals.description.trim(),
    firstComment: drafts.firstComment.trim() !== originals.firstComment.trim(),
  };
  const anyDirty = dirty.title || dirty.description || dirty.firstComment;
  const blankRequired = (Object.keys(required) as EditField[]).some(
    (field) => required[field] && drafts[field].trim() === '',
  );
  const retryAfterSave = slot.status === 'failed' && slot.retry === 'available';
  const markedField = markedFailureField(slot, providers);
  const markedFixed =
    markedField === null
      ? true
      : dirty[markedField] && drafts[markedField].trim() !== '';
  const primaryDisabled =
    saving || blankRequired || (retryAfterSave ? !markedFixed : !anyDirty);
  return { required, dirty, anyDirty, retryAfterSave, markedField, markedFixed, primaryDisabled };
}

export const PostEditor = ({
  slot,
  providers = EMPTY_PROVIDERS,
  onDone,
}: {
  slot: EditableSlot;
  providers?: readonly string[];
  onDone: (saved?: boolean) => void;
}) => {
  const { t } = useI18n();
  const updateSlot = useUpdateSlotMutation();
  const updateFirstComment = useUpdateFirstCommentMutation();
  const retry = useRetrySlotMutation();
  const [drafts, setDrafts] = useState<Record<EditField, string>>(() => originalDrafts(slot));
  const [failure, setFailure] = useState<'save' | 'retry' | null>(null);
  const [saving, setSaving] = useState(false);
  const { required, dirty, anyDirty, retryAfterSave, markedField, markedFixed, primaryDisabled } =
    editorState(slot, providers, drafts, saving);
  const failed = slot.status === 'failed';

  const handlePrimary = async (): Promise<void> => {
    setSaving(true);
    setFailure(null);
    try {
      const slotFields: { slotId: string; title?: string; description?: string } = { slotId: slot.id };
      if (dirty.title) slotFields.title = drafts.title.trim();
      if (dirty.description) slotFields.description = drafts.description.trim();
      if (dirty.title || dirty.description) {
        await mutateAsync(updateSlot.mutate, slotFields);
      }
      if (dirty.firstComment) {
        await mutateAsync(updateFirstComment.mutate, {
          slotId: slot.id,
          firstComment: drafts.firstComment.trim() === '' ? null : drafts.firstComment.trim(),
        });
      }
      if (retryAfterSave) {
        try {
          await mutateAsync(retry.mutate, slot.id);
        } catch {
          setFailure('retry');
          return;
        }
      }
      onDone(true);
    } catch {
      setFailure('save');
    } finally {
      setSaving(false);
    }
  };

  const networks = COMMENT_PROVIDERS.map((provider) => PROVIDER_LABELS[provider]).join(', ');
  const fields: { field: EditField; rows: number; maxLength?: number; placeholder?: string }[] = [
    { field: 'title', rows: 2 },
    { field: 'description', rows: 6, maxLength: DESCRIPTION_MAX_LENGTH, placeholder: t('posts.editDescriptionPlaceholder') },
    { field: 'firstComment', rows: 2, maxLength: FIRST_COMMENT_MAX_LENGTH },
  ];

  let bannerText = t('posts.cardFailedPermanent');
  if (markedField !== null) {
    const markedOriginal = originalDrafts(slot)[markedField];
    bannerText = markedOriginal.trim() === '' ? t(FAILED_BANNER_KEYS[markedField]) : t('posts.editFailedFieldMarked');
  }
  let stickyHint = '';
  if (retryAfterSave && !markedFixed) stickyHint = t('posts.editFixMarkedField');
  else if (anyDirty) stickyHint = t('posts.editUnsavedChanges');

  return (
    <div className="mt-6" id="post-editor" data-testid="post-editor">
      {failed && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/60 bg-destructive-soft px-4 py-3 text-sm font-semibold text-destructive"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{bannerText}</span>
        </p>
      )}
      {fields.map(({ field, rows, maxLength, placeholder }, index) => {
        const blank = required[field] && drafts[field].trim() === '';
        const marked = markedField === field && !markedFixed;
        return (
          <EditorField
            key={field}
            field={field}
            value={drafts[field]}
            dirty={dirty[field]}
            invalid={blank || marked}
            marked={marked}
            first={index === 0 && !failed}
            rows={rows}
            maxLength={maxLength}
            placeholder={placeholder}
            hint={
              field === 'firstComment'
                ? t('posts.firstCommentHint', { networks, max: FIRST_COMMENT_MAX_LENGTH })
                : undefined
            }
            onChange={(value) => setDrafts((current) => ({ ...current, [field]: value }))}
          />
        );
      })}
      {failure !== null && (
        <p className="mt-4 text-sm text-destructive" role="alert">
          {failure === 'retry' ? t('posts.retryError') : t('posts.editSaveError')}
        </p>
      )}
      <div className="sticky bottom-0 z-10 mt-6 flex flex-wrap items-center gap-3 border-t border-line bg-background/95 py-3 backdrop-blur">
        {stickyHint !== '' && (
          <span className="basis-full text-sm font-semibold text-amber-400 sm:flex-1">{stickyHint}</span>
        )}
        <div className="ml-auto flex gap-3">
          <Button type="button" size="sm" variant="outline" className="rounded-full px-5" onClick={() => onDone()} disabled={saving}>
            {t('posts.cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            className="rounded-full px-6"
            data-testid={retryAfterSave ? 'detail-retry' : undefined}
            onClick={() => void handlePrimary()}
            disabled={primaryDisabled}
          >
            {retryAfterSave && <RotateCcw className="size-4" aria-hidden />}
            {retryAfterSave ? t('posts.retryButton') : t('posts.save')}
          </Button>
        </div>
      </div>
    </div>
  );
};
