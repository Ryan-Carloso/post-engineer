'use client';

import { useState } from 'react';
import { SelectField } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { SectionLabel } from '@/components/ui/section-label';
import { FieldHint, FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { useSaveThumbnailTagsMutation } from '@/lib/api-thumbnail-tags';
import {
  THUMBNAIL_BACKGROUNDS,
  THUMBNAIL_EXPRESSIONS,
  THUMBNAIL_FACES,
  THUMBNAIL_TAG_FLAGS,
  THUMBNAIL_TAG_KEYS,
  THUMBNAIL_TEXT_LENGTHS,
  ThumbnailTagsSchema,
  type PostThumbnailTags,
  type ThumbnailTags,
} from '@/lib/contracts/thumbnail-tags';
import { BACKGROUND_LABELS, EXPRESSION_LABELS, FACE_LABELS, FLAG_LABELS, TEXT_LABELS } from './thumbnail-tag-labels';
import { Button } from '@/components/ui/button';

interface Draft {
  face: ThumbnailTags['face'] | null;
  expression: ThumbnailTags['expression'] | null;
  text: ThumbnailTags['text'] | null;
  background: ThumbnailTags['background'] | null;
  arrow: boolean;
  xMark: boolean;
  circle: boolean;
}

const EMPTY_DRAFT: Draft = { face: null, expression: null, text: null, background: null, arrow: false, xMark: false, circle: false };

function pick<Value extends string>(values: readonly Value[], next: string): Value | null {
  return values.find((value) => value === next) ?? null;
}

function sameTags(left: ThumbnailTags, right: ThumbnailTags): boolean {
  return THUMBNAIL_TAG_KEYS.every((key) => left[key] === right[key]);
}

function withFace(draft: Draft, face: ThumbnailTags['face'] | null): Draft {
  if (face === 'none') return { ...draft, face, expression: 'none' };
  return { ...draft, face, expression: draft.expression === 'none' ? null : draft.expression };
}

function TagSelect<Value extends string>({
  id,
  label,
  value,
  values,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: Value | null;
  values: readonly Value[];
  labels: Record<Value, TranslationKey>;
  disabled: boolean;
  onChange: (value: Value | null) => void;
}) {
  const { t } = useI18n();
  return (
    <div>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <SelectField
        id={id}
        aria-label={label}
        className="mt-1"
        value={value}
        placeholder={t('posts.thumbnailTagsChoose')}
        disabled={disabled}
        options={values.map((option) => ({ value: option, label: t(labels[option]) }))}
        onValueChange={(next) => onChange(pick(values, next))}
      />
    </div>
  );
}

function ThumbnailTagsForm({
  postId,
  stored,
  pending,
  onSave,
}: {
  postId: string;
  stored: PostThumbnailTags | null;
  pending: boolean;
  onSave: (tags: ThumbnailTags) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<Draft>(stored === null ? EMPTY_DRAFT : stored.tags);
  const parsed = ThumbnailTagsSchema.safeParse(draft);
  const ready = parsed.success && (stored === null || !sameTags(parsed.data, stored.tags));
  const fieldId = (name: string): string => `thumbnail-tag-${name}-${postId}`;

  return (
    <form
      className="mt-3 grid gap-3 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed.success && ready) onSave(parsed.data);
      }}
    >
      <TagSelect
        id={fieldId('face')}
        label={t('posts.thumbnailTagFace')}
        value={draft.face}
        values={THUMBNAIL_FACES}
        labels={FACE_LABELS}
        disabled={pending}
        onChange={(face) => setDraft((current) => withFace(current, face))}
      />
      <TagSelect
        id={fieldId('expression')}
        label={t('posts.thumbnailTagExpression')}
        value={draft.expression}
        values={THUMBNAIL_EXPRESSIONS.filter((expression) => expression !== 'none' || draft.face === 'none')}
        labels={EXPRESSION_LABELS}
        disabled={pending || draft.face === null || draft.face === 'none'}
        onChange={(expression) => setDraft((current) => ({ ...current, expression }))}
      />
      <TagSelect
        id={fieldId('text')}
        label={t('posts.thumbnailTagText')}
        value={draft.text}
        values={THUMBNAIL_TEXT_LENGTHS}
        labels={TEXT_LABELS}
        disabled={pending}
        onChange={(text) => setDraft((current) => ({ ...current, text }))}
      />
      <TagSelect
        id={fieldId('background')}
        label={t('posts.thumbnailTagBackground')}
        value={draft.background}
        values={THUMBNAIL_BACKGROUNDS}
        labels={BACKGROUND_LABELS}
        disabled={pending}
        onChange={(background) => setDraft((current) => ({ ...current, background }))}
      />
      <div className="flex flex-wrap gap-4 sm:col-span-2">
        {THUMBNAIL_TAG_FLAGS.map((flag) => (
          <label key={flag} className="flex items-center gap-2 text-sm text-primary">
            <Switch
              checked={draft[flag]}
              disabled={pending}
              aria-label={t(FLAG_LABELS[flag])}
              onCheckedChange={(checked) => setDraft((current) => ({ ...current, [flag]: checked }))}
            />
            {t(FLAG_LABELS[flag])}
          </label>
        ))}
      </div>
      <div className="sm:col-span-2">
        <Button variant="ghost"
          type="submit"
          disabled={pending || !ready}
          className="rounded-full bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50"
        >
          {pending ? t('posts.thumbnailTagsSaving') : t('posts.thumbnailTagsSave')}
        </Button>
      </div>
    </form>
  );
}

function sourceNote(stored: PostThumbnailTags | null): TranslationKey {
  if (stored === null) return 'posts.thumbnailTagsEmpty';
  return stored.source === 'owner' ? 'posts.thumbnailTagsByOwner' : 'posts.thumbnailTagsByAgent';
}

export function ThumbnailTagsSection({
  postId,
  detailId = postId,
  stored,
}: {
  postId: string;
  detailId?: string;
  stored: PostThumbnailTags | null;
}): React.JSX.Element {
  const { t } = useI18n();
  const save = useSaveThumbnailTagsMutation(postId, detailId);
  const storedKey = stored === null ? 'untagged' : stored.updatedAt;
  const [formKey, setFormKey] = useState(storedKey);
  if (!save.isPending && formKey !== storedKey) setFormKey(storedKey);
  return (
    <details className="mt-6 border-t border-hairline pt-4">
      <SectionLabel as="summary" className="cursor-pointer">{t('posts.thumbnailTagsTitle')}</SectionLabel>
      <section aria-label={t('posts.thumbnailTagsTitle')}>
        <FieldHint className="mt-2">{t('posts.thumbnailTagsHint')}</FieldHint>
        <p className="mt-2 text-sm text-muted-foreground" data-testid="thumbnail-tags-source">
          {t(sourceNote(stored))}
        </p>
        <ThumbnailTagsForm
          key={formKey}
          postId={postId}
          stored={stored}
          pending={save.isPending}
          onSave={(tags) => save.mutate(tags)}
        />
        {save.isError && <InlineFieldError message={t('posts.thumbnailTagsError')} />}
      </section>
    </details>
  );
}
