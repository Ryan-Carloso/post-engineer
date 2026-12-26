import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { ModalShell } from '@/components/ui/modal-shell';
import { INPUT_CLASS } from '@/lib/ui';
import { useI18n } from '@/lib/i18n/provider';

export interface MastodonConnectDialogProps {
  title: string;
  hint: string;
  instanceLabel: string;
  submitLabel: string;
  securityHint: string;
  closeLabel: string;
  instance: string;
  error: string | null;
  pending: boolean;
  onInstanceChange: (value: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

export function MastodonConnectDialog({
  title,
  hint,
  instanceLabel,
  submitLabel,
  securityHint,
  closeLabel,
  instance,
  error,
  pending,
  onInstanceChange,
  onSubmit,
  onClose,
}: MastodonConnectDialogProps): ReactNode {
  const { t } = useI18n();
  return (
    <ModalShell
      aria-labelledby="mastodon-dialog-title"
      onEscapeClose={onClose}
      onBackdropClose={onClose}
      className="max-h-[90vh] max-w-md overflow-y-auto"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="mastodon-dialog-title" className="text-lg font-bold text-ink">{title}</h2>
          <p className="mt-2 text-sm leading-5 text-muted-text">{hint}</p>
        </div>
        <Button variant="ghost" type="button" aria-label={closeLabel} onClick={onClose} className="rounded-md px-2 py-1 text-xl text-faint hover:bg-sunken hover:text-ink">×</Button>
      </div>
      <form
        className="mt-5 grid gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <FieldLabel>
          {instanceLabel}
          <input
            data-testid="mastodon-instance-input"
            type="text"
            value={instance}
            onChange={(event) => onInstanceChange(event.target.value)}
            autoComplete="off"
            placeholder="mastodon.social"
            className={INPUT_CLASS}
          />
        </FieldLabel>
        {instance.trim() === '' ? (
          <p data-testid="mastodon-field-required" className="text-xs font-medium text-muted-text">
            {t('accounts.fieldRequired', { field: instanceLabel })}
          </p>
        ) : null}
        <Button
          type="submit"
          data-testid="mastodon-connect-button"
          disabled={instance.trim() === '' || pending}
          className="w-full"
        >
          {submitLabel}
        </Button>
        {error ? <InlineFieldError className="mt-0" data-testid="mastodon-connect-error" message={error} /> : null}
        <p className="text-xs leading-4 text-faint">{securityHint}</p>
      </form>
    </ModalShell>
  );
}

