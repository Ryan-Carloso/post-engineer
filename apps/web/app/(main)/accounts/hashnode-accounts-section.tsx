'use client';

import { useRef, useState, type ReactNode } from 'react';
import AccountCard from '@/components/account-card';
import { ProviderIcon } from '@/components/provider-icon';
import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { ModalShell } from '@/components/ui/modal-shell';
import { SelectField } from '@/components/ui/select';
import {
  HashnodeConnectResponseSchema,
  HashnodePublicationsResponseSchema,
  type HashnodePublicationSummary,
} from '@/lib/contracts/accounts';
import { useI18n } from '@/lib/i18n/provider';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { useHashnodeAccountsQuery } from '@/lib/social-accounts-queries';
import { errorCodeOf, hashnodeErrorKey, isHashnodeTokenRejection } from '@/lib/hashnode-ui';
import { ProviderAccountsSection, storedLabelOrigin, storedName } from './provider-accounts-section';

const INPUT_CLASS =
  'mt-1.5 w-full rounded-lg border border-line bg-card px-3.5 py-2.5 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-ink/10 disabled:opacity-60';

interface HashnodeDialogState {
  open: boolean;
  pat: string;
  publications: HashnodePublicationSummary[] | null;
  selectedId: string;
  useManual: boolean;
  manualPublication: string;
  loadingPublications: boolean;
  pending: boolean;
  error: string | null;
  noPublications: boolean;
}

const EMPTY_STATE: HashnodeDialogState = {
  open: false,
  pat: '',
  publications: null,
  selectedId: '',
  useManual: false,
  manualPublication: '',
  loadingPublications: false,
  pending: false,
  error: null,
  noPublications: false,
};

async function jsonBody(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

async function postJson(url: string, payload: unknown): Promise<{ response: Response; body: unknown }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { response, body: await jsonBody(response) };
}

function dialogErrorState(
  current: HashnodeDialogState,
  error: string,
  clearPat: boolean,
  pending: boolean,
  loading: boolean,
): HashnodeDialogState {
  return {
    ...current,
    pending,
    loadingPublications: loading,
    error,
    ...(clearPat ? { pat: '' } : {}),
  };
}

function failureOf(response: Response, body: unknown): { key: ReturnType<typeof hashnodeErrorKey>; clearPat: boolean } {
  const code = errorCodeOf(body);
  const clearPat = isHashnodeTokenRejection(code);
  if (!clearPat) notifyIfSessionExpired(response);
  return { key: hashnodeErrorKey(code), clearPat };
}

function publicationsState(
  current: HashnodeDialogState,
  publications: HashnodePublicationSummary[],
): HashnodeDialogState {
  const first = publications[0];
  return {
    ...current,
    loadingPublications: false,
    publications,
    selectedId: publications.length === 1 && first !== undefined ? first.id : '',
    noPublications: publications.length === 0,
  };
}

function patEditedState(current: HashnodeDialogState, value: string): HashnodeDialogState {
  if (current.publications === null) {
    return { ...current, pat: value, error: null, loadingPublications: false };
  }
  return {
    ...current,
    pat: value,
    error: null,
    loadingPublications: false,
    publications: null,
    selectedId: '',
    noPublications: false,
  };
}

function dialogFlags(dialog: HashnodeDialogState): {
  token: string;
  manualSelector: string;
  multiple: boolean;
  canConnect: boolean;
} {
  const token = dialog.pat.trim();
  const manualSelector = dialog.manualPublication.trim();
  const multiple = dialog.publications !== null && dialog.publications.length > 1;
  const listBlocked = !dialog.useManual && (dialog.noPublications || (multiple && dialog.selectedId === ''));
  const canConnect =
    token !== '' &&
    !dialog.pending &&
    !dialog.loadingPublications &&
    !listBlocked &&
    (!dialog.useManual || manualSelector !== '');
  return { token, manualSelector, multiple, canConnect };
}

function connectPayloadOf(dialog: HashnodeDialogState): Record<string, string> {
  const payload: Record<string, string> = { pat: dialog.pat.trim() };
  if (dialog.useManual) payload.publication = dialog.manualPublication.trim();
  else if (dialog.selectedId !== '') payload.publication = dialog.selectedId;
  return payload;
}

interface HashnodeConnectDialogProps {
  dialog: HashnodeDialogState;
  flags: ReturnType<typeof dialogFlags>;
  onClose: () => void;
  onEditPat: (value: string) => void;
  onEditManual: (value: string) => void;
  onEditSelection: (value: string) => void;
  onToggleManual: () => void;
  onLoadPublications: () => void;
  onConnect: () => void;
}

function HashnodeConnectDialog({
  dialog,
  flags,
  onClose,
  onEditPat,
  onEditManual,
  onEditSelection,
  onToggleManual,
  onLoadPublications,
  onConnect,
}: HashnodeConnectDialogProps): ReactNode {
  const { t } = useI18n();
  if (!dialog.open) return null;
  return (
    <ModalShell
      aria-labelledby="hashnode-dialog-title"
      onEscapeClose={onClose}
      onBackdropClose={onClose}
      data-testid="hashnode-connect-dialog"
      className="max-h-[90vh] max-w-md overflow-y-auto"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="hashnode-dialog-title" className="text-lg font-bold text-ink">
            {t('accounts.hashnodeConnectTitle')}
          </h2>
          <p className="mt-2 text-sm leading-5 text-muted-text">
            {t('accounts.hashnodeConnectHint')}
          </p>
        </div>
        <Button variant="ghost"
          type="button"
          aria-label={t('accounts.closeDialog')}
          onClick={onClose}
          className="rounded-md px-2 py-1 text-xl text-faint hover:bg-sunken hover:text-ink"
        >
          ×
        </Button>
      </div>
      <div className="mt-5 grid gap-4">
        <p className="text-xs font-medium text-muted-text">{t('accounts.hashnodeProNotice')}</p>
        <FieldLabel>
          {t('accounts.hashnodeTokenLabel')}
          <input
            data-testid="hashnode-pat-input"
            type="password"
            value={dialog.pat}
            onChange={(event) => onEditPat(event.target.value)}
            autoComplete="off"
            className={INPUT_CLASS}
          />
        </FieldLabel>
        {flags.token === '' ? (
          <p data-testid="hashnode-field-required" className="text-xs font-medium text-muted-text">
            {t('accounts.fieldRequired', { field: t('accounts.hashnodeTokenLabel') })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            data-testid="hashnode-load-publications-button"
            onClick={onLoadPublications}
            disabled={flags.token === '' || dialog.loadingPublications || dialog.pending}
          >
            {dialog.loadingPublications
              ? t('accounts.hashnodeLoadingPublications')
              : t('accounts.hashnodeLoadPublications')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            data-testid="hashnode-manual-toggle"
            onClick={onToggleManual}
            disabled={dialog.pending}
          >
            {dialog.useManual ? t('accounts.hashnodeUseList') : t('accounts.hashnodeUseManual')}
          </Button>
        </div>
        {dialog.useManual ? (
          <FieldLabel>
            {t('accounts.hashnodeManualLabel')}
            <input
              data-testid="hashnode-manual-publication-input"
              type="text"
              value={dialog.manualPublication}
              onChange={(event) => onEditManual(event.target.value)}
              autoComplete="off"
              className={INPUT_CLASS}
            />
          </FieldLabel>
        ) : null}
        {!dialog.useManual && dialog.publications !== null && dialog.publications.length > 0 ? (
          <div>
            <FieldLabel htmlFor="hashnode-publication-select">
              {t('accounts.hashnodePublicationsLabel')}
            </FieldLabel>
            <SelectField
              id="hashnode-publication-select"
              data-testid="hashnode-publication-select"
              value={dialog.selectedId}
              onValueChange={onEditSelection}
              options={[
                {
                  value: '',
                  label: t('accounts.hashnodePublicationSelectPlaceholder'),
                },
                ...dialog.publications.map((publication) => ({
                  value: publication.id,
                  label: `${publication.title}, ${publication.host}`,
                })),
              ]}
              className="mt-1.5"
            />
          </div>
        ) : null}
        {!dialog.useManual && flags.multiple ? (
          <p data-testid="hashnode-multiple-publications" className="text-xs leading-4 text-muted-text">
            {t('accounts.hashnodeMultiplePublications')}
          </p>
        ) : null}
        {!dialog.useManual && dialog.noPublications ? (
          <InlineFieldError
            className="mt-0"
            data-testid="hashnode-no-publications"
            message={t('accounts.hashnodeNoPublications')}
          />
        ) : null}
        <Button
          type="button"
          data-testid="hashnode-connect-button"
          onClick={onConnect}
          disabled={!flags.canConnect}
          className="w-full"
        >
          {t('accounts.hashnodeConnect')}
        </Button>
        {dialog.error ? (
          <InlineFieldError
            className="mt-0"
            data-testid="hashnode-connect-error"
            message={dialog.error}
          />
        ) : null}
        <p className="text-xs leading-4 text-faint">{t('accounts.hashnodeSecurityHint')}</p>
      </div>
    </ModalShell>
  );
}

export function HashnodeAccountsSection(): ReactNode {
  const { t } = useI18n();
  const query = useHashnodeAccountsQuery();
  const [dialog, setDialog] = useState<HashnodeDialogState>(EMPTY_STATE);
  const publicationsRequestRef = useRef(0);

  const show = (publicationId?: string): void => {
    publicationsRequestRef.current += 1;
    if (publicationId !== undefined) {
      setDialog({
        ...EMPTY_STATE,
        open: true,
        useManual: true,
        manualPublication: publicationId,
      });
      return;
    }
    setDialog({ ...EMPTY_STATE, open: true });
  };

  const close = (): void => {
    publicationsRequestRef.current += 1;
    setDialog((current) => (current.pending ? current : { ...EMPTY_STATE }));
  };

  const editPat = (value: string): void => {
    publicationsRequestRef.current += 1;
    setDialog((current) => patEditedState(current, value));
  };

  const editManual = (value: string): void => {
    setDialog((current) => ({ ...current, manualPublication: value, error: null }));
  };

  const editSelection = (value: string): void => {
    setDialog((current) => ({ ...current, selectedId: value, error: null }));
  };

  const toggleManual = (): void => {
    setDialog((current) => ({ ...current, useManual: !current.useManual, error: null }));
  };

  const loadPublications = async (): Promise<void> => {
    const pat = dialog.pat.trim();
    if (pat === '' || dialog.loadingPublications || dialog.pending) return;
    const request = publicationsRequestRef.current + 1;
    publicationsRequestRef.current = request;
    setDialog((current) => ({
      ...current,
      loadingPublications: true,
      error: null,
      publications: null,
      selectedId: '',
      noPublications: false,
    }));
    try {
      const { response, body } = await postJson('/api/hashnode-connect/publications', { pat });
      if (request !== publicationsRequestRef.current) return;
      if (!response.ok) {
        const failure = failureOf(response, body);
        setDialog((current) => dialogErrorState(current, t(failure.key), failure.clearPat, false, false));
        return;
      }
      const parsed = HashnodePublicationsResponseSchema.safeParse(body);
      if (!parsed.success) {
        setDialog((current) => dialogErrorState(current, t('accounts.hashnodeErrorFailed'), false, false, false));
        return;
      }
      setDialog((current) => publicationsState(current, parsed.data.publications));
    } catch {
      if (request !== publicationsRequestRef.current) return;
      setDialog((current) => dialogErrorState(current, t('accounts.hashnodeErrorFailed'), false, false, false));
    }
  };

  const connect = async (): Promise<void> => {
    const flags = dialogFlags(dialog);
    if (flags.token === '' || dialog.pending || dialog.loadingPublications) return;
    if (dialog.useManual && flags.manualSelector === '') return;
    setDialog((current) => ({ ...current, pending: true, error: null }));
    try {
      const { response, body } = await postJson('/api/hashnode-connect', connectPayloadOf(dialog));
      if (!response.ok) {
        const failure = failureOf(response, body);
        setDialog((current) => dialogErrorState(current, t(failure.key), failure.clearPat, false, false));
        return;
      }
      const parsed = HashnodeConnectResponseSchema.safeParse(body);
      if (!parsed.success) {
        setDialog((current) => dialogErrorState(current, t('accounts.hashnodeErrorFailed'), false, false, false));
        return;
      }
      setDialog({ ...EMPTY_STATE });
      void query.refetch();
    } catch {
      setDialog((current) => dialogErrorState(current, t('accounts.hashnodeErrorFailed'), false, false, false));
    }
  };

  const flags = dialogFlags(dialog);

  return (
    <ProviderAccountsSection
      provider="hashnode"
      icon={<ProviderIcon provider="hashnode" />}
      labelKey="accounts.hashnodeLabel"
      descriptionKey="accounts.hashnodeDescription"
      query={query}
      renderAccount={(account, onDisconnect) => (
        <AccountCard
          key={account.recordId}
          type="hashnode"
          name={storedName(account)}
          labelOrigin={storedLabelOrigin(account)}
          customUrl={account.publicationUrl !== '' ? account.publicationUrl : undefined}
          thumbnail={account.profilePictureUrl}
          error={account.status === 'error'}
          onReconnect={() => show(account.providerAccountId)}
          showDisconnect
          onDisconnect={() => onDisconnect(account.providerAccountId, storedName(account))}
        />
      )}
      onConnect={() => show()}
      dialog={
        <HashnodeConnectDialog
          dialog={dialog}
          flags={flags}
          onClose={close}
          onEditPat={editPat}
          onEditManual={editManual}
          onEditSelection={editSelection}
          onToggleManual={toggleManual}
          onLoadPublications={() => void loadPublications()}
          onConnect={() => void connect()}
        />
      }
    />
  );
}
