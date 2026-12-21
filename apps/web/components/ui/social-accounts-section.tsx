import { useId, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { Badge } from '@/components/ui/badge';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { SpinnerIcon } from '@/lib/ui';
import { SectionHeader } from '@/components/ui/section-header';
import { Card } from '@/components/ui/card';
import { ModalShell } from '@/components/ui/modal-shell';

export interface SocialAccountsSectionProps {
  icon: ReactNode;
  label: string;
  description: string;
  connectedLabel: string;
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

interface ConnectAccountTileProps {
  connectLabel: string;
  connectError: string | null;
  connectDisabled: boolean;
  unavailableMessage: string | null;
  onConnect: () => void;
}

function ConnectAccountTile({
  connectLabel,
  connectError,
  connectDisabled,
  unavailableMessage,
  onConnect,
}: ConnectAccountTileProps): ReactNode {
  const unavailableId = useId();
  const unavailable = unavailableMessage !== null && unavailableMessage !== '';
  return (
    <div className="flex min-h-20 flex-col items-start gap-2">
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          if (unavailable) return;
          onConnect();
        }}
        disabled={connectDisabled || unavailable}
        aria-label={connectLabel}
        aria-describedby={unavailable ? unavailableId : undefined}
        className="size-full min-h-20 border-dashed text-muted-text hover:border-muted-text hover:bg-surface"
      >
        {connectDisabled && !unavailable ? <SpinnerIcon /> : null}
        {connectLabel}
      </Button>
      {unavailable ? (
        <p id={unavailableId} data-testid="provider-not-configured" className="text-sm text-muted-text">
          {unavailableMessage}
        </p>
      ) : null}
      {connectError ? <InlineFieldError className="mt-0" message={connectError} /> : null}
    </div>
  );
}

interface SocialAccountsBodyProps {
  accounts: ReactNode[];
  isLoading: boolean;
  loadError: string | null;
  loadingLabel: string;
  retryLabel: string;
  connectLabel: string;
  connectError: string | null;
  connectDisabled: boolean;
  unavailableMessage: string | null;
  onConnect: () => void;
  onRetry: () => void;
}

function SocialAccountsBody({
  accounts,
  isLoading,
  loadError,
  loadingLabel,
  retryLabel,
  connectLabel,
  connectError,
  connectDisabled,
  unavailableMessage,
  onConnect,
  onRetry,
}: SocialAccountsBodyProps): ReactNode {
  if (isLoading) {
    return <DeferredLoading loading label={loadingLabel} className="py-6" />;
  }
  if (loadError) {
    return <SocialAccountsLoadError message={loadError} retryLabel={retryLabel} onRetry={onRetry} />;
  }
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {accounts}
      <ConnectAccountTile
        connectLabel={connectLabel}
        connectError={connectError}
        connectDisabled={connectDisabled}
        unavailableMessage={unavailableMessage}
        onConnect={onConnect}
      />
    </div>
  );
}

export default function SocialAccountsSection({
  icon,
  label,
  description,
  connectedLabel,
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
  return (
    <Card as="section" variant="clipped" padding="none">
      <div className="flex items-center justify-between gap-4 p-4 lg:p-6">
        <div className="flex min-w-0 items-center gap-3.5">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-hairline bg-card shadow-[0_4px_12px_rgba(16,23,40,0.06)]">
            {icon}
          </span>
          <SectionHeader
            size="lg"
            title={
              <>
                {label} <span className="text-sm font-medium text-faint">({count})</span>
              </>
            }
            description={description}
            className="min-w-0"
          />
        </div>
        <div className="hidden shrink-0 items-center gap-2 sm:flex">
          <Badge variant="success" className="gap-2">
            <span aria-hidden="true" className="size-2 rounded-full bg-emerald-500" />
            {connectedLabel}
          </Badge>
          {errorLabel ? (
            <Badge variant="danger" className="gap-2">
              <span aria-hidden="true" className="size-2 rounded-full bg-destructive" />
              {errorLabel}
            </Badge>
          ) : null}
        </div>
      </div>
      <div className="p-4 pt-0 lg:p-6 lg:pt-0">
        <SocialAccountsBody
          accounts={accounts}
          isLoading={isLoading}
          loadError={loadError}
          loadingLabel={loadingLabel}
          retryLabel={retryLabel}
          connectLabel={connectLabel}
          connectError={connectError}
          connectDisabled={connectDisabled}
          unavailableMessage={unavailableMessage}
          onConnect={onConnect}
          onRetry={onRetry}
        />
      </div>
      {disconnectError ? (
        <InlineFieldError className="mt-0 px-4 pb-4 lg:px-6 lg:pb-6" data-testid="disconnect-error" message={disconnectError} />
      ) : null}
      {dialog}
    </Card>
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
        <button type="button" aria-label={closeLabel} onClick={onClose} className="rounded-md px-2 py-1 text-xl text-faint hover:bg-sunken hover:text-ink">×</button>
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
        <input data-testid={`${idPrefix}-handle-input`} type="text" value={handle} onChange={(event) => onHandleChange(event.target.value)} autoComplete="off" className="mt-1.5 w-full rounded-lg border border-line bg-card px-3.5 py-2.5 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-ink/10" />
      </FieldLabel>
      <FieldLabel>
        {passwordLabel}
        <input data-testid={`${idPrefix}-password-input`} type="password" value={appPassword} onChange={(event) => onPasswordChange(event.target.value)} autoComplete="off" className="mt-1.5 w-full rounded-lg border border-line bg-card px-3.5 py-2.5 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-ink/10" />
      </FieldLabel>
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
        <input data-testid={`${idPrefix}-api-key-input`} type="password" value={apiKey} onChange={(event) => onApiKeyChange(event.target.value)} autoComplete="off" className="mt-1.5 w-full rounded-lg border border-line bg-card px-3.5 py-2.5 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-ink/10" />
      </FieldLabel>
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
        <button type="button" aria-label={closeLabel} onClick={onClose} className="rounded-md px-2 py-1 text-xl text-faint hover:bg-sunken hover:text-ink">×</button>
      </div>
      <div className="mt-5 grid gap-4">
        <FieldLabel>
          {siteUrlLabel}
          <input data-testid="wordpress-site-url-input" type="text" value={siteUrl} onChange={(event) => onSiteUrlChange(event.target.value)} autoComplete="off" inputMode="url" className="mt-1.5 w-full rounded-lg border border-line bg-card px-3.5 py-2.5 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-ink/10" />
        </FieldLabel>
        <FieldLabel>
          {usernameLabel}
          <input data-testid="wordpress-username-input" type="text" value={username} onChange={(event) => onUsernameChange(event.target.value)} autoComplete="off" className="mt-1.5 w-full rounded-lg border border-line bg-card px-3.5 py-2.5 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-ink/10" />
        </FieldLabel>
        <FieldLabel>
          {passwordLabel}
          <input data-testid="wordpress-password-input" type="password" value={applicationPassword} onChange={(event) => onPasswordChange(event.target.value)} autoComplete="off" className="mt-1.5 w-full rounded-lg border border-line bg-card px-3.5 py-2.5 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-ink/10" />
        </FieldLabel>
        <Button type="button" data-testid="wordpress-connect-button" onClick={onSubmit} disabled={!siteUrl.trim() || !username.trim() || !applicationPassword.trim() || pending} className="w-full">
          {submitLabel}
        </Button>
        {error ? <InlineFieldError className="mt-0" data-testid="wordpress-connect-error" message={error} /> : null}
        <p className="text-xs leading-4 text-faint">{securityHint}</p>
      </div>
    </ModalShell>
  );
}

function SocialAccountsLoadError({ message, retryLabel, onRetry }: { message: string; retryLabel: string; onRetry: () => void }): ReactNode {
  return (
    <div className="rounded-xl border border-destructive/30 bg-destructive-soft/50 p-5 text-center">
      <InlineFieldError className="mt-0" message={message} />
      <button type="button" onClick={onRetry} className="mt-3 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-on-ink hover:bg-ink-soft">{retryLabel}</button>
    </div>
  );
}
