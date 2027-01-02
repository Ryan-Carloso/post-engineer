'use client';

import {
  COMMENT_PROVIDERS,
  isTitleProvider,
  type SocialProvider,
} from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { PostCreditNote } from '@/components/post-credit-note';
import { FieldHint, FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { INPUT_CLASS } from '@/lib/ui';
import { SelectField } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PUBLISH_CAPTION_MAX_LENGTH } from '@/lib/contracts/publish-limits';
import {
  DESCRIPTION_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  type ComposerDraft,
  type ComposerField,
  type ComposerPrivacy,
} from '@/lib/post-composer/compose';
import type { BoardOption } from '@/lib/pinterest-boards';

const PRIVACY_OPTIONS: ReadonlyArray<{ value: ComposerPrivacy; key: TranslationKey }> = [
  { value: 'public', key: 'composer.privacyPublic' },
  { value: 'unlisted', key: 'composer.privacyUnlisted' },
  { value: 'private', key: 'composer.privacyPrivate' },
];

function isCommentProvider(provider: SocialProvider): boolean {
  return (COMMENT_PROVIDERS as readonly string[]).includes(provider);
}

export function PostFields({
  draft,
  providers,
  boards,
  boardsLoading,
  boardsError,
  issueFor,
  disabled,
  onChange,
  onBoardChange,
  onCreateBoard,
}: {
  draft: ComposerDraft;
  providers: readonly SocialProvider[];
  boards: BoardOption[];
  boardsLoading: boolean;
  boardsError: boolean;
  issueFor: (field: ComposerField) => string | null;
  disabled: boolean;
  onChange: (patch: Partial<ComposerDraft>) => void;
  onBoardChange: (boardId: string) => void;
  onCreateBoard: (() => void) | null;
}) {
  const { t } = useI18n();
  const youtube = providers.includes('youtube');
  const pinterest = providers.includes('pinterest');
  const caption = providers.some((provider) => !isTitleProvider(provider));
  const firstComment = providers.some(isCommentProvider);
  const firstCommentIssue = issueFor('firstComment');

  return (
    <Card as="section" data-testid="composer-fields">
      <h2 className="text-base font-semibold text-ink">{t('composer.fieldsLabel')}</h2>

      <div className="mt-4 space-y-4">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <FieldLabel htmlFor="composer-title">
              {t('composer.titleLabel')}
            </FieldLabel>
            <span className="text-xs text-faint tabular-nums">
              {draft.title.length}/{TITLE_MAX_LENGTH}
            </span>
          </div>
          <input
            id="composer-title"
            type="text"
            value={draft.title}
            maxLength={TITLE_MAX_LENGTH}
            disabled={disabled}
            onChange={(event) => onChange({ title: event.target.value })}
            className={INPUT_CLASS}
          />
          {issueFor('title') !== null && <InlineFieldError message={issueFor('title') ?? ''} />}
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-3">
            <FieldLabel htmlFor="composer-description">
              {t('composer.descriptionLabel')}
            </FieldLabel>
            <span className="text-xs text-faint tabular-nums">
              {draft.description.length}/{DESCRIPTION_MAX_LENGTH}
            </span>
          </div>
          <textarea
            id="composer-description"
            rows={5}
            value={draft.description}
            maxLength={DESCRIPTION_MAX_LENGTH}
            disabled={disabled}
            onChange={(event) => onChange({ description: event.target.value })}
            className={INPUT_CLASS}
          />
          {issueFor('description') !== null && (
            <InlineFieldError message={issueFor('description') ?? ''} />
          )}
          <PostCreditNote />
        </div>

        {draft.mode === 'asap' && caption ? (
          <div>
            <FieldLabel htmlFor="composer-caption">
              {t('composer.captionLabel')}
            </FieldLabel>
            <textarea
              id="composer-caption"
              rows={3}
              value={draft.caption}
              maxLength={PUBLISH_CAPTION_MAX_LENGTH}
              disabled={disabled}
              onChange={(event) => onChange({ caption: event.target.value })}
              className={INPUT_CLASS}
            />
            <FieldHint>{t('composer.captionHint')}</FieldHint>
          </div>
        ) : null}

        {draft.mode === 'asap' && youtube ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FieldLabel htmlFor="composer-tags">
                {t('composer.tagsLabel')}
              </FieldLabel>
              <input
                id="composer-tags"
                type="text"
                value={draft.tags}
                disabled={disabled}
                onChange={(event) => onChange({ tags: event.target.value })}
                className={INPUT_CLASS}
                placeholder={t('composer.tagsPlaceholder')}
              />
              <FieldHint>{t('composer.tagsHint')}</FieldHint>
              {issueFor('tags') !== null && <InlineFieldError message={issueFor('tags') ?? ''} />}
            </div>
            <div>
              <FieldLabel htmlFor="composer-privacy">
                {t('composer.privacyLabel')}
              </FieldLabel>
              <SelectField
                id="composer-privacy"
                value={draft.privacyStatus}
                disabled={disabled}
                onValueChange={(next) => {
                  const option = PRIVACY_OPTIONS.find((candidate) => candidate.value === next);
                  if (option !== undefined) onChange({ privacyStatus: option.value });
                }}
                options={PRIVACY_OPTIONS.map((option) => ({ value: option.value, label: t(option.key) }))}
                className="mt-1.5"
              />
            </div>
          </div>
        ) : null}

        {pinterest ? (
          <PinterestBoardField
            boardId={draft.pinterestBoardId}
            boards={boards}
            boardsLoading={boardsLoading}
            boardsError={boardsError}
            issue={issueFor('board')}
            disabled={disabled}
            onBoardChange={onBoardChange}
            onCreateBoard={onCreateBoard}
          />
        ) : null}

        {firstComment ? (
          <div>
            <FieldLabel htmlFor="composer-first-comment">
              {t('composer.firstCommentLabel')}
            </FieldLabel>
            <textarea
              id="composer-first-comment"
              rows={2}
              value={draft.firstComment}
              disabled={disabled}
              onChange={(event) => onChange({ firstComment: event.target.value })}
              className={INPUT_CLASS}
            />
            <FieldHint>{t('composer.firstCommentHint')}</FieldHint>
            {firstCommentIssue !== null && (
              <InlineFieldError message={firstCommentIssue} />
            )}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function PinterestBoardField({
  boardId,
  boards,
  boardsLoading,
  boardsError,
  issue,
  disabled,
  onBoardChange,
  onCreateBoard,
}: {
  boardId: string;
  boards: BoardOption[];
  boardsLoading: boolean;
  boardsError: boolean;
  issue: string | null;
  disabled: boolean;
  onBoardChange: (boardId: string) => void;
  onCreateBoard: (() => void) | null;
}) {
  const { t } = useI18n();
  return (
    <div>
      <FieldLabel htmlFor="composer-board">
        {t('composer.boardLabel')}
      </FieldLabel>
      <SelectField
        id="composer-board"
        value={boardId === '' ? null : boardId}
        disabled={disabled || boardsLoading || boardsError}
        placeholder={boardsLoading ? t('composer.boardLoading') : t('composer.boardSelect')}
        onValueChange={onBoardChange}
        options={boards.map((board) => ({ value: board.id, label: board.name }))}
        className="mt-1.5"
      />
      <FieldHint>{t('composer.boardHint')}</FieldHint>
      {boardsError ? <InlineFieldError message={t('composer.boardError')} /> : null}
      {!boardsLoading && !boardsError && boards.length === 0 ? (
        <>
          <InlineFieldError message={t('composer.boardNone')} />
          {onCreateBoard !== null ? (
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onCreateBoard} className="mt-2">
              {t('composer.boardCreate')}
            </Button>
          ) : null}
        </>
      ) : null}
      {issue !== null && <InlineFieldError message={issue} />}
    </div>
  );
}
