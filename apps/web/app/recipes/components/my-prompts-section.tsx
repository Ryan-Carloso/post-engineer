'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useDeleteCollapse } from '@/hooks/use-delete-collapse';
import { useUrlState, type UrlState } from '@/hooks/use-url-state';
import { useI18n } from '@/lib/i18n/provider';
import { useCopyPrompt } from '@/lib/use-copy-prompt';
import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { SelectField } from '@/components/ui/select';
import { INPUT_CLASS, SpinnerIcon } from '@/lib/ui';
import { filterPromptSummaries } from '@/lib/prompt-search';
import { PROMPT_KINDS, PROMPT_SEARCH_MAX_LENGTH, legacyPromptKind, type PromptKind } from '@/lib/contracts/prompts';
import {
  useCreatePromptMutation,
  useDeletePromptMutation,
  useUpdatePromptMutation,
  useUserPromptsQuery,
} from '@/lib/use-user-prompts';
import { fetchPrompt, promptFailureKey, type PromptCallFailure, type PromptDraft } from '@/lib/user-prompts-client';
import type { PromptSummary } from '@/lib/user-prompts-types';
import UserPromptForm, { PROMPT_KIND_LABEL_KEYS, type UserPromptFormInitial } from './user-prompt-form';
import UserPromptRow from './user-prompt-row';

const EMPTY_DRAFT: UserPromptFormInitial = { title: '', prompt: '', kind: '', visibility: 'private' };

const EMPTY_PROMPTS: PromptSummary[] = [];

type FormState = { mode: 'new' } | { mode: 'edit'; slug: string; draft: PromptDraft };

function promptSlug(prompt: PromptSummary): string {
  return prompt.slug;
}

function ownListing(
  data: ReturnType<typeof useUserPromptsQuery>['data'],
  search: string,
): { listing: PromptSummary[] | null; displayable: PromptSummary[]; own: PromptSummary[] } {
  const listing = data !== undefined && data.success ? data.body.prompts : null;
  const displayable = listing === null ? EMPTY_PROMPTS : listing.filter((prompt) => prompt.source === 'own');
  return { listing, displayable, own: filterPromptSummaries(displayable, { q: search }) };
}

function KindFilterSelect({
  kindFilter,
  onKindFilter,
}: {
  kindFilter: PromptKind | undefined;
  onKindFilter: (kind: PromptKind | undefined) => void;
}): React.ReactElement {
  const { t } = useI18n();
  return (
    <SelectField
      value={kindFilter === undefined ? 'all' : kindFilter}
      onValueChange={(value) => onKindFilter(value === 'all' ? undefined : (value as PromptKind))}
      aria-label={t('userPrompts.kindFilterLabel')}
      data-testid="user-prompts-kind-filter"
      options={[
        { value: 'all', label: t('userPrompts.kindFilterAll') },
        ...PROMPT_KINDS.map((kind) => ({ value: kind, label: t(PROMPT_KIND_LABEL_KEYS[kind]) })),
      ]}
    />
  );
}

function readPromptKind(url: UrlState): PromptKind | undefined {
  const kindParam = url.get('kind');
  return PROMPT_KINDS.find((kind) => kind === kindParam);
}

function readPromptSearch(url: UrlState): string {
  const searchParam = url.get('q');
  return searchParam === null ? '' : searchParam;
}

const FILTER_THRESHOLD = 8;

function resolveSectionError(errorMessage: string | null, copyFailed: boolean, copyFailedMessage: string): string | null {
  if (errorMessage !== null) return errorMessage;
  return copyFailed ? copyFailedMessage : null;
}

function scrollToHash(section: HTMLElement | null): void {
  if (section === null || window.location.hash !== '#prompts') return;
  if (typeof section.scrollIntoView === 'function') section.scrollIntoView({ block: 'start' });
}

export default function MyPromptsSection(): React.ReactElement {
  const { t } = useI18n();
  const url = useUrlState();
  const kindFilter = readPromptKind(url);
  const search = readPromptSearch(url);
  const setKindFilter = (kind: PromptKind | undefined): void => {
    url.setParam('kind', kind ?? null);
  };
  const setSearch = (value: string): void => {
    url.setParam('q', value === '' ? null : value);
  };
  const query = useUserPromptsQuery(kindFilter);
  const createMutation = useCreatePromptMutation();
  const updateMutation = useUpdatePromptMutation();
  const deleteMutation = useDeletePromptMutation();
  const copier = useCopyPrompt();

  const [form, setForm] = useState<FormState | null>(null);
  const [failure, setFailure] = useState<PromptCallFailure | null>(null);
  const [loadingSlug, setLoadingSlug] = useState<string | null>(null);

  const { listing, displayable, own } = ownListing(query.data, search);
  const { rows, listRef } = useDeleteCollapse<PromptSummary, HTMLUListElement>(own, promptSlug);
  const searching = search.trim() !== '' || kindFilter !== undefined;
  const emptyMessage = rows.length > 0 ? null : searching ? t('userPrompts.noResults') : t('userPrompts.empty');
  const busy =
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending ||
    loadingSlug !== null ||
    copier.loadingSlug !== null;

  const closeForm = (): void => {
    setForm(null);
    setFailure(null);
    copier.clearFailure();
  };

  const openNew = (): void => {
    setFailure(null);
    copier.clearFailure();
    setForm({ mode: 'new' });
  };

  const openEdit = async (prompt: PromptSummary): Promise<void> => {
    setFailure(null);
    copier.clearFailure();
    setLoadingSlug(prompt.slug);
    const result = await fetchPrompt(prompt.slug);
    setLoadingSlug(null);
    if (!result.success) {
      setFailure(result);
      return;
    }
    const detail = result.body.prompt;
    setForm({
      mode: 'edit',
      slug: detail.slug,
      draft: {
        title: detail.title,
        prompt: detail.body,
        kind: legacyPromptKind(detail.kind),
        visibility: detail.visibility,
      },
    });
  };

  const submit = async (draft: PromptDraft): Promise<void> => {
    setFailure(null);
    const result =
      form?.mode === 'edit'
        ? await updateMutation.mutateAsync({
          slug: form.slug,
          changes: {
            title: draft.title,
            prompt: draft.prompt,
            kind: draft.kind,
            visibility: draft.visibility,
          },
        })
        : await createMutation.mutateAsync(draft);
    if (result.success) {
      closeForm();
      return;
    }
    setFailure(result);
  };

  const remove = async (prompt: PromptSummary): Promise<void> => {
    setFailure(null);
    const result = await deleteMutation.mutateAsync(prompt.slug);
    if (!result.success) setFailure(result);
  };

  const toggleVisibility = async (prompt: PromptSummary): Promise<void> => {
    setFailure(null);
    const result = await updateMutation.mutateAsync({
      slug: prompt.slug,
      changes: { visibility: prompt.visibility === 'public' ? 'private' : 'public' },
    });
    if (!result.success) setFailure(result);
  };

  const formPending = createMutation.isPending || updateMutation.isPending;
  const shownFailure = failure ?? copier.failure;
  const errorMessage = shownFailure === null ? null : t(promptFailureKey(shownFailure));
  const displayError = resolveSectionError(errorMessage, copier.copyFailed, t('recipes.copyFailed'));

  return (
    <section ref={scrollToHash} id="prompts" className="flex scroll-mt-24 flex-col gap-4" data-testid="my-prompts-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold tracking-tight text-ink">{t('userPrompts.stepTitle')}</h2>
        <Button type="button" size="sm" variant="outline" onClick={openNew} disabled={form !== null || busy} data-testid="new-user-prompt-btn">
          <Plus aria-hidden />
          {t('userPrompts.newPrompt')}
        </Button>
      </div>

      {form === null ? null : (
        <UserPromptForm
          key={form.mode === 'edit' ? form.slug : 'new'}
          mode={form.mode}
          initial={form.mode === 'edit' ? form.draft : EMPTY_DRAFT}
          pending={formPending}
          errorMessage={errorMessage}
          onSubmit={(draft) => void submit(draft)}
          onCancel={closeForm}
        />
      )}

      {form === null && displayError !== null ? (
        <InlineFieldError className="mt-0" message={displayError} />
      ) : null}

      {listing === null || (displayable.length <= FILTER_THRESHOLD && !searching) ? null : (
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="search"
            value={search}
            maxLength={PROMPT_SEARCH_MAX_LENGTH}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('userPrompts.searchPlaceholder')}
            aria-label={t('userPrompts.searchLabel')}
            data-testid="user-prompts-search"
            className={INPUT_CLASS}
          />
          <div className="sm:mt-1.5 sm:w-52 sm:shrink-0">
            <KindFilterSelect kindFilter={kindFilter} onKindFilter={setKindFilter} />
          </div>
        </div>
      )}

      {query.isPending ? (
        <p className="flex items-center gap-2 text-sm text-muted-text">
          <SpinnerIcon />
        </p>
      ) : listing === null ? (
        <div className="flex flex-wrap items-center gap-3">
          <InlineFieldError className="mt-0" message={t('userPrompts.loadError')} />
          <Button
            type="button"
            onClick={() => void query.refetch()}
            className="rounded-lg border border-line bg-card px-3 py-1.5 text-xs font-semibold text-ink hover:border-ink"
          >
            {t('userPrompts.retry')}
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-text">{emptyMessage}</p>
      ) : (
        <ul ref={listRef} className="grid grid-cols-1 gap-2">
          {rows.map(({ item: prompt, leaving }) => (
            <UserPromptRow
              key={prompt.slug}
              prompt={prompt}
              busy={busy}
              leaving={leaving}
              copied={copier.copiedSlug === prompt.slug}
              onCopy={() => void copier.copyPrompt(prompt.slug)}
              onEdit={() => void openEdit(prompt)}
              onToggleVisibility={() => void toggleVisibility(prompt)}
              onDelete={() => void remove(prompt)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
