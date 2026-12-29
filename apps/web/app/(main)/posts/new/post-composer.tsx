'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';

import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { usePersonaListQuery, useSocialAccountsQuery } from '@/lib/api';
import { accountOption, type AccountOption } from '@/lib/account-options';
import { isSocialProvider, type SocialProvider } from '@/lib/contracts/providers';
import { useI18n } from '@/lib/i18n/provider';
import { formatFileSize } from '@/lib/ui';
import { AccountField } from './account-field';
import { MissingIssuesHint, resolveEmptyReason, useMissingSubmissionIssues } from './submit-readiness';
import { MediaField, type MediaSelection } from './media-field';
import { PersonaField } from './persona-field';
import { PostFields } from './post-fields';
import { ResultPanel } from './result-panel';
import { WhenField } from './when-field';
import { usePinterestBoardsQuery } from './boards';
import { usePersonaSuggestion } from './use-persona-suggestion';
import {
  personaDraftPatch,
  pruneAccounts,
  pruneDisconnectedAccounts,
  suggestPersona,
} from './composer-accounts';
import { serverIssues } from '@/lib/post-composer/server-issues';
import {
  buildSubmission,
  browserTimezone,
  createDraft,
  defaultPublishAt,
  MAX_CAROUSEL_IMAGES,
  mediaKindOf,
  mediaMaxBytes,
  providersForMedia,
  publishAtBounds,
  resolveMediaContentType,
  selectedProviders,
  TIMEZONES,
  type ComposerDraft,
  type ComposerField,
  type ComposerIssue,
} from '@/lib/post-composer/compose';
import {
  ComposerRequestError,
  publishExisting,
  uploadMediaFiles,
  type PublishResult,
  type UploadedMedia,
} from '@/lib/post-composer/request';
import {
  emptyPersonaDefaultAccounts,
  totalBoundAccounts,
  type PersonaDefaultAccounts,
} from '@/lib/persona-publishing-accounts';

type SubmitStatus =
  | { kind: 'idle' }
  | { kind: 'uploading'; percent: number }
  | { kind: 'publishing' }
  | { kind: 'done'; result: PublishResult };

const subscribe = (): (() => void) => () => undefined;

export function PostComposer() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<ComposerDraft>(() => createDraft('UTC'));
  const [mediaList, setMediaList] = useState<MediaSelection[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [issues, setIssues] = useState<ComposerIssue[]>([]);
  const [failure, setFailure] = useState<'upload' | 'publish' | null>(null);
  const [status, setStatus] = useState<SubmitStatus>({ kind: 'idle' });
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const [timezoneTouched, setTimezoneTouched] = useState(false);
  const [publishAtTouched, setPublishAtTouched] = useState(false);
  const uploadRef = useRef<UploadedMedia | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  const personasQuery = usePersonaListQuery();
  const personas = useMemo(() => personasQuery.data ?? [], [personasQuery.data]);
  const personasReady = personasQuery.data !== undefined;
  const accountsQuery = useSocialAccountsQuery();
  const accounts = useMemo<AccountOption[]>(
    () => (accountsQuery.data?.accounts ?? []).filter((account) => isSocialProvider(account.provider)).map(accountOption),
    [accountsQuery.data],
  );

  const connectedAccountIds = useMemo(
    () => new Set(accounts.map((account) => `${account.provider}\0${account.id}`)),
    [accounts],
  );

  const suggestPersonaAgain = usePersonaSuggestion({
    personas: personasQuery.data,
    accounts: accountsQuery.data,
    onSuggest: (persona) => {
      setDraft((current) => suggestPersona(current, persona, connectedAccountIds));
    },
  });

  const selectedPersona = personas.find((persona) => persona.id === draft.personaId);
  const boundAccounts = useMemo<PersonaDefaultAccounts | null>(() => {
    if (draft.personaId === null) return null;
    if (selectedPersona !== undefined) return selectedPersona.boundAccounts ?? emptyPersonaDefaultAccounts();
    return personasReady ? emptyPersonaDefaultAccounts() : null;
  }, [draft.personaId, selectedPersona, personasReady]);

  const visibleAccounts = useMemo(() => {
    if (boundAccounts === null) return accounts;
    return accounts.filter((account) =>
      boundAccounts[account.provider as SocialProvider].includes(account.id),
    );
  }, [accounts, boundAccounts]);

  const emptyReason = resolveEmptyReason(accounts.length, boundAccounts, draft.mediaKind);

  const pinterestAccountId = (draft.accounts.pinterest ?? [])[0] ?? null;
  const boardsQuery = usePinterestBoardsQuery(pinterestAccountId);
  const boards = boardsQuery.data ?? [];

  if (mounted && !timezoneTouched) {
    setTimezoneTouched(true);
    setDraft((current) => {
      const nextTimezone = browserTimezone();
      return {
        ...current,
        timezone: nextTimezone,
        publishAt: publishAtTouched ? current.publishAt : defaultPublishAt(new Date(), nextTimezone),
      };
    });
  }

  useEffect(() => {
    if (mediaList.length === 0) return undefined;
    return () => {
      for (const item of mediaList) URL.revokeObjectURL(item.previewUrl);
    };
  }, [mediaList]);

  if (
    draft.pinterestBoardId !== '' &&
    boardsQuery.data !== undefined &&
    !boardsQuery.data.some((board) => board.id === draft.pinterestBoardId)
  ) {
    setDraft((current) => ({ ...current, pinterestBoardId: '' }));
  }

  const busy = status.kind === 'uploading' || status.kind === 'publishing';
  const missingIssues = useMissingSubmissionIssues(draft, connectedAccountIds, boundAccounts);
  const providers = selectedProviders(draft.accounts);
  const bounds = mounted
    ? publishAtBounds(new Date(), draft.timezone)
    : { min: '', max: '' };
  const timezones = mounted
    ? TIMEZONES.includes(draft.timezone)
      ? TIMEZONES
      : [draft.timezone, ...TIMEZONES]
    : ['UTC'];

  const clearFeedback = useCallback(() => {
    setIssues([]);
    setFailure(null);
  }, []);

  const changeDraft = useCallback(
    (patch: Partial<ComposerDraft>) => {
      clearFeedback();
      setDraft((current) => ({ ...current, ...patch }));
    },
    [clearFeedback],
  );

  const resetSubmission = useCallback(() => {
    uploadRef.current = null;
    idempotencyKeyRef.current = null;
    setStatus({ kind: 'idle' });
    clearFeedback();
  }, [clearFeedback]);

  const onSelectFiles = useCallback(
    (files: File[]) => {
      const selections: MediaSelection[] = [];
      for (const file of files) {
        const contentType = resolveMediaContentType(file);
        if (contentType === null) {
          setFileError(t('composer.mediaUnsupported'));
          return;
        }
        const limit = mediaMaxBytes(contentType);
        if (file.size > limit) {
          setFileError(t('composer.mediaTooLarge', { limit: formatFileSize(limit) }));
          return;
        }
        selections.push({ file, contentType, kind: mediaKindOf(contentType), previewUrl: '' });
      }
      const [firstPick] = selections;
      if (firstPick === undefined) return;
      setFileError(null);
      resetSubmission();
      if (firstPick.kind === 'video') {
        const video = { ...firstPick, previewUrl: URL.createObjectURL(firstPick.file) };
        setMediaList([video]);
        setDraft((current) => ({
          ...current,
          mediaKind: 'video',
          mediaCount: 1,
          accounts: pruneAccounts(current.accounts, 'video'),
        }));
        return;
      }
      setMediaList((current) => {
        const base = current.length > 0 && current[0]?.kind === 'image' ? current : [];
        const merged = [...base, ...selections.map((item) => ({ ...item, previewUrl: URL.createObjectURL(item.file) }))];
        if (merged.length > MAX_CAROUSEL_IMAGES) {
          setFileError(t('composer.mediaTooMany', { max: MAX_CAROUSEL_IMAGES }));
          return merged.slice(0, MAX_CAROUSEL_IMAGES);
        }
        return merged;
      });
      setDraft((current) => {
        const baseCount = current.mediaKind === 'image' ? current.mediaCount : 0;
        return {
          ...current,
          mediaKind: 'image',
          mediaCount: Math.min(baseCount + selections.length, MAX_CAROUSEL_IMAGES),
          accounts: pruneAccounts(current.accounts, 'image'),
        };
      });
    },
    [resetSubmission, t],
  );

  const onRemoveFile = useCallback(
    (index: number) => {
      setFileError(null);
      resetSubmission();
      setMediaList((current) => current.filter((_, candidate) => candidate !== index));
      setDraft((current) => {
        const nextCount = Math.max(0, current.mediaCount - 1);
        return {
          ...current,
          mediaKind: nextCount === 0 ? null : current.mediaKind,
          mediaCount: nextCount,
          pinterestBoardId: nextCount === 0 ? '' : current.pinterestBoardId,
        };
      });
    },
    [resetSubmission],
  );

  const onSelectTextMode = useCallback(() => {
    setMediaList([]);
    setFileError(null);
    resetSubmission();
    setDraft((current) => ({ ...current, mediaKind: 'text', mediaCount: 0, accounts: pruneAccounts(current.accounts, 'text') }));
  }, [resetSubmission]);

  const onClearTextMode = useCallback(() => {
    resetSubmission();
    setDraft((current) => ({ ...current, mediaKind: null }));
  }, [resetSubmission]);

  const onToggleAccount = useCallback(
    (provider: SocialProvider, id: string) => {
      clearFeedback();
      setDraft((current) => {
        const currentIds = current.accounts[provider] ?? [];
        const nextIds =
          provider === 'pinterest'
            ? currentIds.includes(id)
              ? []
              : [id]
            : currentIds.includes(id)
              ? currentIds.filter((candidate) => candidate !== id)
              : [...currentIds, id];
        return {
          ...current,
          accounts: { ...current.accounts, [provider]: nextIds },
          pinterestBoardId: provider === 'pinterest' && nextIds.length === 0 ? '' : current.pinterestBoardId,
        };
      });
    },
    [clearFeedback],
  );

  const onChangePersona = useCallback(
    (personaId: string | null) => {
      clearFeedback();
      const persona = personas.find((candidate) => candidate.id === personaId);
      setDraft((current) => ({ ...current, ...personaDraftPatch(persona, current.mediaKind, connectedAccountIds) }));
    },
    [clearFeedback, connectedAccountIds, personas],
  );

  const issueFor = useCallback(
    (field: ComposerField): string | null => {
      const issue = issues.find((candidate) => candidate.field === field);
      return issue === undefined ? null : t(issue.key, issue.vars);
    },
    [issues, t],
  );

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    const submitDraft: ComposerDraft = {
      ...draft,
      accounts: pruneDisconnectedAccounts(draft.accounts, connectedAccountIds),
    };
    const submission = buildSubmission(submitDraft, { now: new Date(), boundAccounts });
    if (!submission.ok) {
      setIssues(submission.issues);
      setFailure(null);
      return;
    }
    const textOnly = submission.plan.mediaKind === 'text';
    if (!textOnly && mediaList.length === 0) return;
    clearFeedback();
    const idempotencyKey = idempotencyKeyRef.current ?? crypto.randomUUID();
    idempotencyKeyRef.current = idempotencyKey;
    try {
      let uploaded: UploadedMedia | { kind: 'text' };
      if (textOnly) {
        uploaded = { kind: 'text' };
      } else if (mediaList.length === 0) {
        return;
      } else {
        let fileUpload = uploadRef.current;
        if (fileUpload === null) {
          setStatus({ kind: 'uploading', percent: 0 });
          fileUpload = await uploadMediaFiles(
            mediaList.map((item) => ({ file: item.file, contentType: item.contentType })),
            (percent) => setStatus({ kind: 'uploading', percent }),
          );
          uploadRef.current = fileUpload;
        }
        uploaded = fileUpload;
      }
      setStatus({ kind: 'publishing' });
      const result = await publishExisting(submission.plan, uploaded, idempotencyKey);
      uploadRef.current = null;
      idempotencyKeyRef.current = null;
      setStatus({ kind: 'done', result });
      await queryClient.invalidateQueries({ queryKey: ['schedule-status'] });
      await queryClient.invalidateQueries({ queryKey: ['schedule-range'] });
      await queryClient.invalidateQueries({ queryKey: ['schedule-has-any-post'] });
    } catch (error) {
      const requestError = error instanceof ComposerRequestError ? error : null;
      const expiredUpload =
        requestError !== null &&
        (requestError.code === 'VIDEO_UPLOAD_EXPIRED' ||
          requestError.code === 'VIDEO_UPLOAD_NOT_FOUND' ||
          requestError.code === 'VIDEO_UPLOAD_CONSUMED');
      if (expiredUpload) uploadRef.current = null;
      setFailure(
        requestError !== null && requestError.stage === 'publish' && !expiredUpload
          ? 'publish'
          : 'upload',
      );
      setIssues(requestError === null ? [] : serverIssues(requestError));
      setStatus({ kind: 'idle' });
    }
  };

  const resetAll = (): void => {
    setMediaList([]);
    setFileError(null);
    setIssues([]);
    setFailure(null);
    setStatus({ kind: 'idle' });
    uploadRef.current = null;
    idempotencyKeyRef.current = null;
    setTimezoneTouched(false);
    setPublishAtTouched(false);
    suggestPersonaAgain();
    setDraft(() => {
      const timezone = browserTimezone();
      return {
        ...createDraft(timezone),
        publishAt: defaultPublishAt(new Date(), timezone),
      };
    });
  };

  const submitLabel =
    status.kind === 'uploading'
      ? t('composer.uploading', { percent: status.percent })
      : status.kind === 'publishing'
        ? t('composer.publishing')
        : draft.mode === 'asap'
          ? t('composer.submitAsap')
          : t('composer.submitScheduled');

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <div>
        <Button asChild variant="ghost" size="sm" className="mb-1 -ml-2">
          <Link href="/posts">
            <ArrowLeft aria-hidden />
            {t('composer.back')}
          </Link>
        </Button>
        <PageHeader title={t('composer.title')} />
      </div>

      {status.kind === 'done' ? (
        <ResultPanel result={status.result} timezone={draft.timezone} onAgain={resetAll} />
      ) : (
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]"
          data-testid="composer-form"
          noValidate
        >
          <div className="flex min-w-0 flex-col gap-5">
            <PersonaField
              personas={personas}
              loading={personasQuery.isLoading}
              value={draft.personaId}
              boundCount={boundAccounts === null ? null : totalBoundAccounts(boundAccounts)}
              disabled={busy}
              error={personasQuery.isError}
              onRetry={() => {
                void personasQuery.refetch();
              }}
              onChange={onChangePersona}
            />
            <AccountField
              accounts={visibleAccounts}
              providers={providersForMedia(draft.mediaKind)}
              selected={draft.accounts}
              loading={accountsQuery.isLoading}
              error={accountsQuery.isError}
              issue={issueFor('accounts') ?? issueFor('persona')}
              disabled={busy}
              onToggle={onToggleAccount}
              emptyReason={emptyReason}
            />
            <MediaField
              media={mediaList}
              textMode={draft.mediaKind === 'text'}
              issue={issueFor('media')}
              error={fileError}
              disabled={busy}
              onSelect={onSelectFiles}
              onRemove={onRemoveFile}
              onSelectText={onSelectTextMode}
              onClearText={onClearTextMode}
            />
            <PostFields
              draft={draft}
              providers={providers}
              boards={boards}
              boardsLoading={boardsQuery.isLoading}
              boardsError={boardsQuery.isError}
              issueFor={issueFor}
              disabled={busy}
              onChange={changeDraft}
              onBoardChange={(pinterestBoardId) => changeDraft({ pinterestBoardId })}
            />
          </div>

          <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-6">
            <WhenField
              mode={draft.mode}
              publishAt={draft.publishAt}
              timezone={draft.timezone}
              min={bounds.min}
              max={bounds.max}
              issues={issues
                .filter((issue) => issue.field === 'schedule')
                .map((issue) => t(issue.key, issue.vars))}
              timezones={timezones}
              disabled={busy}
              onModeChange={(mode) => changeDraft({ mode })}
              onPublishAtChange={(publishAt) => {
                setPublishAtTouched(true);
                changeDraft({ publishAt });
              }}
              onTimezoneChange={(timezone) => {
                setTimezoneTouched(true);
                if (!publishAtTouched) {
                  changeDraft({ timezone, publishAt: defaultPublishAt(new Date(), timezone) });
                  return;
                }
                changeDraft({ timezone });
              }}
            />

            {failure !== null ? (
              <div
                role="alert"
                className="rounded-xl border border-destructive/25 bg-destructive-soft px-3 py-2.5"
                data-testid="composer-error"
              >
                <p className="text-sm font-semibold text-destructive">{t('composer.errorTitle')}</p>
                <p className="mt-1 text-xs text-destructive">
                  {failure === 'upload' ? t('composer.errorUpload') : t('composer.errorPublish')}
                </p>
              </div>
            ) : null}

            <div>
              <Button
                type="submit"
                size="lg"
                disabled={busy || missingIssues.length > 0}
                aria-describedby={missingIssues.length > 0 ? 'composer-submit-hint' : undefined}
                className="w-full"
                data-testid="composer-submit"
              >
                {submitLabel}
              </Button>
              <MissingIssuesHint issues={missingIssues} />
            </div>
          </aside>
        </form>
      )}
    </div>
  );
}
