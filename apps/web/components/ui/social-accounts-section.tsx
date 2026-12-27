import { useId, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { ACCOUNT_GRID_CLASS } from '@/components/account-tile';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { Badge } from '@/components/ui/badge';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { SpinnerIcon } from '@/lib/ui';
import { SectionHeader } from '@/components/ui/section-header';
import { ModalShell } from '@/components/ui/modal-shell';
import { INPUT_CLASS } from '@/lib/ui';

export interface SocialAccountsSectionProps {
  icon: ReactNode;
  label: string;
  description: string;
  errorLabel?: string | null;
  count: number;
  accounts: ReactNode[];
  isLoading: boolean;
  loadError: string | null;
  connectLabel: string;
  connectError: string | null;
  disconnectError?: string | null;
  connectDisabled: boolean;
  unavailableMessage?: string | null;
  loadingLabel: string;
  retryLabel: string;
  onConnect: () => void;
  onRetry: () => void;
  dialog?: ReactNode;
}

interface ConnectButtonProps {
  connectLabel: string;
  connectDisabled: boolean;
  unavailableMessage: string | null;
  onConnect: () => void;
}

function ConnectButton({ connectLabel, connectDisabled, unavailableMessage, onConnect }: ConnectButtonProps): ReactNode {
  const { t } = useI18n();
  const unavailableId = useId();
  const unavailable = unavailableMessage !== null && unavailableMessage !== '';
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-text hover:bg-sunken hover:text-ink"
        onClick={onConnect}
        disabled={connectDisabled || unavailable}
        aria-label={connectLabel}
        aria-describedby={unavailable ? unavailableId : undefined}
      >
        {connectDisabled && !unavailable ? <SpinnerIcon /> : <Plus aria-hidden />}
        {t('accounts.connectAction')}
      </Button>
      {unavailable ? (
        <p id={unavailableId} data-testid="provider-not-configured" className="basis-full text-sm text-muted-text">
          {unavailableMessage}
        </p>
      ) : null}
    </>
  );
}

interface ConnectTileProps extends ConnectButtonProps {
  icon: ReactNode;
  label: string;
  description: string;
  error: string | null;
  dialog: ReactNode;
}

function ConnectTile({
  icon,
  label,
  description,
  connectLabel,
  connectDisabled,
  unavailableMessage,
  onConnect,
  error,
  dialog,
}: ConnectTileProps): ReactNode {
  const { t } = useI18n();
  const hintId = useId();
  const unavailable = unavailableMessage !== null && unavailableMessage !== '';
  const connecting = connectDisabled && !unavailable;
  return (
    <section data-connected={false} className="min-w-0">
      <Button
        type="button"
        variant="ghost"
        onClick={onConnect}
        disabled={connectDisabled || unavailable}
        aria-label={connectLabel}
        aria-describedby={hintId}
        className="group h-auto w-full flex-col items-start justify-start gap-3 rounded-2xl border border-line bg-card p-4 text-left whitespace-normal hover:border-muted-text hover:bg-card"
      >
        <span className="flex w-full items-center justify-between">
          <span className="flex size-8 items-center justify-center">{icon}</span>
          <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-sunken text-muted-text group-hover:text-ink">
            {connecting ? <SpinnerIcon /> : <Plus />}
          </span>
        </span>
        <span className="text-base font-semibold text-ink">{label}</span>
      </Button>
      <p id={hintId} data-testid={unavailable ? 'provider-not-configured' : undefined} className={unavailable ? 'mt-2 text-sm text-muted-text' : 'sr-only'}>
        {unavailable ? unavailableMessage : `${t('accounts.connectAction')}. ${description}`}
      </p>
      {error !== null && error !== '' ? <InlineFieldError message={error} /> : null}
      {dialog}
    </section>
  );
}

export default function SocialAccountsSection({
  icon,
  label,
  description,
  errorLabel,
  count,
  accounts,
  isLoading,
  loadError,
  connectLabel,
  connectError,
  disconnectError,
  connectDisabled,
  unavailableMessage = null,
  loadingLabel,
  retryLabel,
  onConnect,
  onRetry,
  dialog,
}: SocialAccountsSectionProps): ReactNode {
  const connected = count > 0;
  if (!connected && !isLoading && loadError === null) {
    return (
      <ConnectTile
        icon={icon}
        label={label}
        description={description}
        connectLabel={connectLabel}
        connectDisabled={connectDisabled}
        unavailableMessage={unavailableMessage}
        onConnect={onConnect}
        error={connectError ?? disconnectError ?? null}
        dialog={dialog}
      />
    );
  }
  return (
    <section className="min-w-0" data-connected={connected}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="flex size-6 shrink-0 items-center justify-center">{icon}</span>
          <SectionHeader title={label} description={connected ? undefined : description} className="min-w-0" />
          {errorLabel ? <Badge variant="danger">{errorLabel}</Badge> : null}
        </div>
        {isLoading || loadError ? null : (
          <ConnectButton
            connectLabel={connectLabel}
            connectDisabled={connectDisabled}
            unavailableMessage={unavailableMessage}
            onConnect={onConnect}
          />
        )}
      </div>
      {isLoading ? <DeferredLoading loading label={loadingLabel} className="py-6" /> : null}
      {loadError ? <SocialAccountsLoadError message={loadError} retryLabel={retryLabel} onRetry={onRetry} /> : null}
      {connected && !isLoading && !loadError ? (
        <div className={cn('mt-2', ACCOUNT_GRID_CLASS)}>{accounts}</div>
      ) : null}
      {connectError ? <InlineFieldError message={connectError} /> : null}
      {disconnectError ? <InlineFieldError data-testid="disconnect-error" message={disconnectError} /> : null}
      {dialog}
    </section>
  );
}

function RequiredFieldHint({ testId, fieldLabel }: { testId: string; fieldLabel: string }): ReactNode {
  const { t } = useI18n();
  return (
    <p data-testid={testId} className="text-xs font-medium text-muted-text">
      {t('accounts.fieldRequired', { field: fieldLabel })}
    </p>
  );
}

export interface KeyConnectDialogProps {
  title: string;
  hint: string;
  handleLabel: string;
  passwordLabel: string;
  submitLabel: string;
  securityHint: string;
  closeLabel: string;
  handle: string;
  appPassword: string;
  error: string | null;
  pending: boolean;
  idPrefix?: string;
  guide?: ReactNode;
  onHandleChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

interface ConnectDialogShellProps {
  title: string;
  hint: string;
  closeLabel: string;
  idPrefix: string;
  onClose: () => void;
  children: ReactNode;
}

function ConnectDialogShell({
  title,
  hint,
  closeLabel,
  idPrefix,
  onClose,
  children,
}: ConnectDialogShellProps): ReactNode {
  return (
    <ModalShell
      aria-labelledby={`${idPrefix}-dialog-title`}
      onEscapeClose={onClose}
      onBackdropClose={onClose}
      className="max-h-[90vh] max-w-md overflow-y-auto"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id={`${idPrefix}-dialog-title`} className="text-lg font-bold text-ink">{title}</h2>
          <p className="mt-2 text-sm leading-5 text-muted-text">{hint}</p>
        </div>
        <Button variant="ghost" type="button" aria-label={closeLabel} onClick={onClose} className="rounded-md px-2 py-1 text-xl text-faint hover:bg-sunken hover:text-ink">×</Button>
      </div>
      <div className="mt-5 grid gap-4">{children}</div>
    </ModalShell>
  );
}

export function KeyConnectDialog({
  title,
  hint,
  handleLabel,
  passwordLabel,
  submitLabel,
  securityHint,
  closeLabel,
  handle,
  appPassword,
  error,
  pending,
  idPrefix = 'bluesky',
  guide,
  onHandleChange,
  onPasswordChange,
  onSubmit,
  onClose,
}: KeyConnectDialogProps): ReactNode {
  return (
    <ConnectDialogShell title={title} hint={hint} closeLabel={closeLabel} idPrefix={idPrefix} onClose={onClose}>
      {guide}
      <FieldLabel>
        {handleLabel}
        <input data-testid={`${idPrefix}-handle-input`} type="text" value={handle} onChange={(event) => onHandleChange(event.target.value)} autoComplete="off" className={INPUT_CLASS} />
      </FieldLabel>
      <FieldLabel>
        {passwordLabel}
        <input data-testid={`${idPrefix}-password-input`} type="password" value={appPassword} onChange={(event) => onPasswordChange(event.target.value)} autoComplete="off" className={INPUT_CLASS} />
      </FieldLabel>
      {!handle.trim() ? <RequiredFieldHint testId={`${idPrefix}-field-required`} fieldLabel={handleLabel} /> : null}
      {handle.trim() && !appPassword.trim() ? <RequiredFieldHint testId={`${idPrefix}-field-required`} fieldLabel={passwordLabel} /> : null}
      <Button type="button" data-testid={`${idPrefix}-connect-button`} onClick={onSubmit} disabled={!handle.trim() || !appPassword.trim() || pending} className="w-full">
        {submitLabel}
      </Button>
      {error ? <InlineFieldError className="mt-0" data-testid={`${idPrefix}-connect-error`} message={error} /> : null}
      <p className="text-xs leading-4 text-faint">{securityHint}</p>
    </ConnectDialogShell>
  );
}

export interface ApiKeyConnectDialogProps {
  title: string;
  hint: string;
  apiKeyLabel: string;
  submitLabel: string;
  securityHint: string;
  closeLabel: string;
  apiKey: string;
  error: string | null;
  pending: boolean;
  idPrefix?: string;
  onApiKeyChange: (value: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

export function ApiKeyConnectDialog({
  title,
  hint,
  apiKeyLabel,
  submitLabel,
  securityHint,
  closeLabel,
  apiKey,
  error,
  pending,
  idPrefix = 'devto',
  onApiKeyChange,
  onSubmit,
  onClose,
}: ApiKeyConnectDialogProps): ReactNode {
  return (
    <ConnectDialogShell title={title} hint={hint} closeLabel={closeLabel} idPrefix={idPrefix} onClose={onClose}>
      <FieldLabel>
        {apiKeyLabel}
        <input data-testid={`${idPrefix}-api-key-input`} type="password" value={apiKey} onChange={(event) => onApiKeyChange(event.target.value)} autoComplete="off" className={INPUT_CLASS} />
      </FieldLabel>
      {!apiKey.trim() ? <RequiredFieldHint testId={`${idPrefix}-field-required`} fieldLabel={apiKeyLabel} /> : null}
      <Button type="button" data-testid={`${idPrefix}-connect-button`} onClick={onSubmit} disabled={!apiKey.trim() || pending} className="w-full">
        {submitLabel}
      </Button>
      {error ? <InlineFieldError className="mt-0" data-testid={`${idPrefix}-connect-error`} message={error} /> : null}
      <p className="text-xs leading-4 text-faint">{securityHint}</p>
    </ConnectDialogShell>
  );
}

export interface WordpressConnectDialogProps {
  title: string;
  hint: string;
  siteUrlLabel: string;
  usernameLabel: string;
  passwordLabel: string;
  submitLabel: string;
  securityHint: string;
  closeLabel: string;
  siteUrl: string;
  username: string;
  applicationPassword: string;
  error: string | null;
  pending: boolean;
  onSiteUrlChange: (value: string) => void;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

export function WordpressConnectDialog({
  title,
  hint,
  siteUrlLabel,
  usernameLabel,
  passwordLabel,
  submitLabel,
  securityHint,
  closeLabel,
  siteUrl,
  username,
  applicationPassword,
  error,
  pending,
  onSiteUrlChange,
  onUsernameChange,
  onPasswordChange,
  onSubmit,
  onClose,
}: WordpressConnectDialogProps): ReactNode {
  return (
    <ModalShell
      aria-labelledby="wordpress-dialog-title"
      onEscapeClose={onClose}
      onBackdropClose={onClose}
      className="max-h-[90vh] max-w-md overflow-y-auto"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="wordpress-dialog-title" className="text-lg font-bold text-ink">{title}</h2>
          <p className="mt-2 text-sm leading-5 text-muted-text">{hint}</p>
        </div>
        <Button variant="ghost" type="button" aria-label={closeLabel} onClick={onClose} className="rounded-md px-2 py-1 text-xl text-faint hover:bg-sunken hover:text-ink">×</Button>
      </div>
      <div className="mt-5 grid gap-4">
        <FieldLabel>
          {siteUrlLabel}
          <input data-testid="wordpress-site-url-input" type="text" value={siteUrl} onChange={(event) => onSiteUrlChange(event.target.value)} autoComplete="off" inputMode="url" className={INPUT_CLASS} />
        </FieldLabel>
        <FieldLabel>
          {usernameLabel}
          <input data-testid="wordpress-username-input" type="text" value={username} onChange={(event) => onUsernameChange(event.target.value)} autoComplete="off" className={INPUT_CLASS} />
        </FieldLabel>
        <FieldLabel>
          {passwordLabel}
          <input data-testid="wordpress-password-input" type="password" value={applicationPassword} onChange={(event) => onPasswordChange(event.target.value)} autoComplete="off" className={INPUT_CLASS} />
        </FieldLabel>
        {!siteUrl.trim() ? <RequiredFieldHint testId="wordpress-field-required" fieldLabel={siteUrlLabel} /> : null}
        {siteUrl.trim() && !username.trim() ? <RequiredFieldHint testId="wordpress-field-required" fieldLabel={usernameLabel} /> : null}
        {siteUrl.trim() && username.trim() && !applicationPassword.trim() ? <RequiredFieldHint testId="wordpress-field-required" fieldLabel={passwordLabel} /> : null}
        <Button type="button" data-testid="wordpress-connect-button" onClick={onSubmit} disabled={!siteUrl.trim() || !username.trim() || !applicationPassword.trim() || pending} className="w-full">
          {submitLabel}
        </Button>
        {error ? <InlineFieldError className="mt-0" data-testid="wordpress-connect-error" message={error} /> : null}
        <p className="text-xs leading-4 text-faint">{securityHint}</p>
      </div>
    </ModalShell>
  );
}

export function SocialAccountsLoadError({ message, retryLabel, onRetry }: { message: string; retryLabel: string; onRetry: () => void }): ReactNode {
  return (
    <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive-soft/50 p-5 text-center">
      <InlineFieldError className="mt-0" message={message} />
      <Button variant="ghost" type="button" onClick={onRetry} className="mt-3 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-on-ink hover:bg-ink-soft">{retryLabel}</Button>
    </div>
  );
}
