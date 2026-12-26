'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { useI18n } from '@/lib/i18n/provider';
import { INPUT_CLASS } from '@/lib/ui';

export interface ApiKeyFormValues {
  name: string;
}

export default function ApiKeyForm({
  mode,
  initialName,
  pending,
  failed,
  onSubmit,
  onCancel,
}: {
  mode: 'create' | 'edit';
  initialName: string;
  pending: boolean;
  failed: boolean;
  onSubmit: (values: ApiKeyFormValues) => void;
  onCancel: () => void;
}): ReactNode {
  const { t } = useI18n();
  const [name, setName] = useState(initialName);
  const trimmed = name.trim();
  const canSubmit = !pending && trimmed.length > 0;

  return (
    <form
      data-testid={mode === 'create' ? 'create-api-key-form' : 'edit-api-key-form'}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit) return;
        onSubmit({ name: trimmed });
      }}
    >
      <div>
        <FieldLabel htmlFor="api-key-name-input">{t('apiKeys.nameLabel')}</FieldLabel>
        <input
          id="api-key-name-input"
          data-testid="api-key-name-input"
          value={name}
          placeholder={t('apiKeys.namePlaceholder')}
          disabled={pending}
          maxLength={64}
          onChange={(event) => setName(event.target.value)}
          className={INPUT_CLASS}
        />
        <p data-testid="api-key-all-personas-note" className="mt-1 text-xs text-muted-text">{t('apiKeys.allPersonasHint')}</p>
      </div>
      {failed ? (
        <InlineFieldError className="mt-0" data-testid={mode === 'create' ? 'create-api-key-error' : 'edit-api-key-error'} message={t(mode === 'create' ? 'apiKeys.createError' : 'apiKeys.updateError')} />
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" data-testid="api-key-cancel" disabled={pending} onClick={onCancel} className="rounded-lg border border-line bg-card px-4 py-2 text-sm font-semibold text-ink">
          {t('apiKeys.cancel')}
        </Button>
        <Button type="submit" data-testid={mode === 'create' ? 'submit-create-key-btn' : 'save-api-key-btn'} disabled={!canSubmit} className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-on-ink disabled:opacity-50">
          {mode === 'create' ? t('apiKeys.createSubmit') : t('apiKeys.save')}
        </Button>
      </div>
    </form>
  );
}
