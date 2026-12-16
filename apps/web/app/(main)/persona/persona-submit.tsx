'use client';

import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useFormContext } from 'react-hook-form';
import { createPersona, useUpdatePersonaMutation } from '@/lib/api';
import { usePersonaStore } from '@/lib/store';
import { useI18n } from '@/lib/i18n/provider';
import { scrollToErrorField } from '@/lib/scroll-to-error';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { HttpStatusError, surfaceAppErrorMessage } from '@/lib/errors';
import { localizeIdentityCardResult, validateIdentityCardText } from '@/lib/persona-identity-card-form';
import { PERSONA_IDENTITY_CARD_QUERY_KEY } from '@/lib/persona-identity-card-api';
import { totalBoundAccounts, type PersonaDefaultAccounts, samePublishingAccounts } from '@/lib/persona-publishing-accounts';
import { SpinnerIcon } from '@/lib/ui';
import { personaIdFromPath, personaKitHref } from '@/lib/persona-kit';
import { queueGithubStarPrompt } from '@/components/github-star-prompt';
import { PIPELINE_TEMPLATE_SLUGS } from '@/lib/contracts/persona-pipeline-templates';

export function resolveEditingPersonaId(pathname: string, editId: string | null): string | null {
  return personaIdFromPath(pathname) ?? editId;
}

interface PublishingAccountsResponse {
  success: boolean;
  error?: string;
}

async function savePublishingAccounts(
  personaId: string,
  accounts: PersonaDefaultAccounts,
  saveError: string,
): Promise<void> {
  const res = await fetch(`/api/persona/publishing-accounts?personaId=${encodeURIComponent(personaId)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accounts }),
  });
  if (!res.ok) notifyIfSessionExpired(res);
  let body: PublishingAccountsResponse;
  try {
    body = (await res.json()) as PublishingAccountsResponse;
  } catch {
    throw new Error(saveError);
  }
  if (!res.ok || body.success !== true) {
    throw new Error(typeof body.error === 'string' && body.error !== '' ? body.error : saveError);
  }
}

function createdPersonaHref(personaId: string | undefined): string {
  return personaId ? personaKitHref(personaId) : '/personas';
}

function queueStarPromptAfterFirstPersona(personasBefore: unknown): void {
  if (Array.isArray(personasBefore) && personasBefore.length === 0) queueGithubStarPrompt();
}

type PersonaStoreState = ReturnType<typeof usePersonaStore.getState>;
type Translate = ReturnType<typeof useI18n>['t'];
type UpdatePersonaMutation = ReturnType<typeof useUpdatePersonaMutation>;

async function submitPersonaEdit(deps: {
  state: PersonaStoreState;
  personaId: string;
  t: Translate;
  queryClient: QueryClient;
  updateMutation: UpdatePersonaMutation;
  loadedAccounts: PersonaDefaultAccounts | null;
  afterSave: () => void;
}): Promise<void> {
  const { state, personaId, t, queryClient, updateMutation, loadedAccounts, afterSave } = deps;
  const formData = state.buildPersonaEditFormData();
  const result = localizeIdentityCardResult(await updateMutation.mutateAsync({ personaId, formData }), t);
  usePersonaStore.getState().setResult(result);
  if (!result.success) return;
  await queryClient.invalidateQueries({ queryKey: [PERSONA_IDENTITY_CARD_QUERY_KEY, personaId] });
  if (loadedAccounts === null || !samePublishingAccounts(state.publishingAccounts, loadedAccounts)) {
    try {
      await savePublishingAccounts(personaId, state.publishingAccounts, t('persona.publishingAccountsSaveError'));
    } catch (error) {
      usePersonaStore.getState().setResult({
        success: false,
        error: surfaceAppErrorMessage(error, t('persona.publishingAccountsSaveError')),
        code: error instanceof HttpStatusError ? error.code : undefined,
      });
      scrollToErrorField('accounts');
      return;
    }
    usePersonaStore.getState().setLoadedPublishingAccounts(state.publishingAccounts);
  }
  await queryClient.invalidateQueries({ queryKey: ['persona-list'] });
  afterSave();
}

async function submitPersonaCreate(deps: {
  state: PersonaStoreState;
  t: Translate;
  queryClient: QueryClient;
  pushHref: (href: string) => void;
}): Promise<void> {
  const { state, t, queryClient, pushHref } = deps;
  const personasBefore = queryClient.getQueryData<unknown>(['persona-list']);
  const result = localizeIdentityCardResult(await createPersona(state.buildPersonaFormData()), t);
  const createResult = result.success || result.error ? result : { success: false, error: t('persona.errServer') };
  usePersonaStore.getState().setResult(createResult);
  if (!result.success) return;
  queueStarPromptAfterFirstPersona(personasBefore);
  await queryClient.invalidateQueries({ queryKey: ['persona-list'] });
  pushHref(createdPersonaHref(result.personaId));
}

function firstSubmitError(
  state: PersonaStoreState,
  editingPersonaId: string | null,
  t: Translate,
): { error: string; field: string } | null {
  if (!state.name.trim()) return { error: t('persona.errName'), field: 'name' };
  if (totalBoundAccounts(state.publishingAccounts) === 0) {
    return { error: t('publishing.mustSelectAccount'), field: 'accounts' };
  }
  if (!editingPersonaId && !(PIPELINE_TEMPLATE_SLUGS as readonly string[]).includes(state.pipelineTemplate)) {
    return { error: t('personaPipeline.templateInvalid'), field: 'pipelineTemplate' };
  }
  const cardCheck = validateIdentityCardText(state.identityCardDraft);
  if (!cardCheck.ok) return { error: t(cardCheck.errorKey), field: 'identity-card' };
  return null;
}

interface PersonaSubmitProps {
  editId: string | null;
  onSaved?: () => void;
}

export const PersonaSubmit = ({ editId, onSaved }: PersonaSubmitProps) => {
  const { t } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const updateMutation = useUpdatePersonaMutation();
  const { handleSubmit: validateForm } = useFormContext();
  const [isPending, setIsPending] = useState(false);
  const accountsLoaded = usePersonaStore((s) => s.publishingAccountsLoaded);
  const loadedAccounts = usePersonaStore((s) => s.loadedPublishingAccounts);

  const editingPersonaId = resolveEditingPersonaId(pathname, editId);
  const isEditing = Boolean(editingPersonaId);
  const afterSave = onSaved ?? (() => router.back());

  const handleSubmit = async () => {
    const state = usePersonaStore.getState();
    const submitError = firstSubmitError(state, editingPersonaId, t);
    if (submitError !== null) {
      state.setResult({ success: false, error: submitError.error });
      scrollToErrorField(submitError.field);
      return;
    }

    state.setResult(null);
    setIsPending(true);
    state.setSubmitting(true);
    try {
      if (editingPersonaId) {
        await submitPersonaEdit({
          state,
          personaId: editingPersonaId,
          t,
          queryClient,
          updateMutation,
          loadedAccounts,
          afterSave,
        });
      } else {
        await submitPersonaCreate({ state, t, queryClient, pushHref: (href) => router.push(href) });
      }
    } catch (error) {
      usePersonaStore.getState().setResult({
        success: false,
        error: surfaceAppErrorMessage(error, t('persona.errServer')),
        code: error instanceof HttpStatusError ? error.code : undefined,
      });
    } finally {
      setIsPending(false);
      usePersonaStore.getState().setSubmitting(false);
    }
  };

  return (
    <div>
      <button
        type="button"
        onClick={validateForm(() => void handleSubmit())}
        disabled={isPending || updateMutation.isPending || (isEditing && !accountsLoaded)}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3 text-sm font-semibold text-on-ink transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isPending ? (
          <>
            <SpinnerIcon />
            {t(isEditing ? 'personas.saving' : 'persona.submitting')}
          </>
        ) : (
          t(isEditing ? 'personas.save' : 'persona.submit')
        )}
      </button>
      <p className="mt-3 text-center text-sm leading-5 text-muted-text">
        {t(isEditing ? 'personas.saveHint' : 'persona.submitHint')}
      </p>
    </div>
  );
};
