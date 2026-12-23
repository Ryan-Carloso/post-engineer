'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import PersonaAvatar from '@/components/persona-avatar';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { FieldHint, FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { useI18n } from '@/lib/i18n/provider';
import { INPUT_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';

export interface PermissionPersona {
  id: string;
  name: string;
  avatarUrl?: string;
  photoUrl?: string;
  aiLabel?: boolean;
}

export interface ApiKeyFormValues {
  name: string;
  personaIds: string[] | null;
}

interface AllPersonasRowProps {
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}

function AllPersonasRow({ checked, disabled, onCheckedChange }: AllPersonasRowProps): ReactNode {
  const { t } = useI18n();
  return (
    <div data-testid="api-key-all-personas-row" className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-ink">{t('apiKeys.scopeAll')}</span>
        <span className="block text-xs text-muted-text">{t('apiKeys.personasAllHint')}</span>
      </span>
      <Switch
        data-testid="api-key-all-personas"
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-label={t('apiKeys.scopeAll')}
      />
    </div>
  );
}

function PersonaOptionRow({ persona, checked, pending, onToggle }: { persona: PermissionPersona; checked: boolean; pending: boolean; onToggle: (personaId: string, on: boolean) => void }): ReactNode {
  const { t } = useI18n();
  return (
    <Card
      padding="none"
      data-testid={`api-key-persona-${persona.id}`}
      className={cn(
        'flex items-center gap-3 rounded-xl px-3 py-2',
        checked ? 'border-brand' : 'border-line',
      )}
    >
      <PersonaAvatar name={persona.name} avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-ink">{persona.name}</span>
        <span className="block truncate text-xs text-muted-text">
          {persona.aiLabel === true ? t('apiKeys.personaAi') : t('apiKeys.personaStandard')}
        </span>
      </span>
      <input
        type="checkbox"
        data-testid={`api-key-persona-check-${persona.id}`}
        checked={checked}
        disabled={pending}
        aria-label={persona.name}
        onChange={(event) => onToggle(persona.id, event.target.checked)}
      />
    </Card>
  );
}

function canSubmitForm(params: {
  pending: boolean;
  personasLoading: boolean;
  name: string;
  mode: 'create' | 'edit';
  personasLoadFailed: boolean;
  allPersonas: boolean;
  personaIds: string[];
}): boolean {
  if (params.pending || params.personasLoading || params.name.trim().length === 0) return false;
  if (params.mode === 'create' && params.personasLoadFailed) return false;
  if (params.allPersonas) return true;
  if (params.mode === 'edit' && params.personasLoadFailed) return true;
  return params.personaIds.length > 0;
}

function PersonaPicker({ personas, personasLoading, personasLoadFailed, personaIds, allPersonas, pending, onToggle, onAllChange }: {
  personas: PermissionPersona[];
  personasLoading: boolean;
  personasLoadFailed: boolean;
  personaIds: string[];
  allPersonas: boolean;
  pending: boolean;
  onToggle: (personaId: string, on: boolean) => void;
  onAllChange: (checked: boolean) => void;
}): ReactNode {
  const { t } = useI18n();
  const allPersonasRow = <AllPersonasRow checked={allPersonas} disabled={pending} onCheckedChange={onAllChange} />;
  if (personasLoading) {
    return (
      <p data-testid="api-key-personas-loading" className="text-sm text-muted-text">
        {t('apiKeys.personasLoading')}
      </p>
    );
  }
  if (personas.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <p data-testid="api-key-personas-none" className="text-sm text-muted-text">
          {personasLoadFailed ? t('apiKeys.personasLoadError') : t('apiKeys.personasNone')}
        </p>
        {personasLoadFailed ? null : allPersonasRow}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold tracking-wide text-muted-text">{t('apiKeys.personasLabel')}</p>
      <FieldHint className="mt-0">{t('apiKeys.personasHelp')}</FieldHint>
      {allPersonasRow}
      <div data-testid="api-key-persona-list" className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1">
        {personas.map((persona) => (
          <PersonaOptionRow
            key={persona.id}
            persona={persona}
            checked={personaIds.includes(persona.id)}
            pending={pending}
            onToggle={onToggle}
          />
        ))}
      </div>
    </div>
  );
}

export default function ApiKeyPermissionsForm({
  mode,
  personas,
  personasLoading,
  personasLoadFailed,
  initialName,
  initialPersonaIds,
  pending,
  failed,
  onSubmit,
  onCancel,
}: {
  mode: 'create' | 'edit';
  personas: PermissionPersona[];
  personasLoading: boolean;
  personasLoadFailed: boolean;
  initialName: string;
  initialPersonaIds: string[] | null;
  pending: boolean;
  failed: boolean;
  onSubmit: (values: ApiKeyFormValues) => void;
  onCancel: () => void;
}): ReactNode {
  const { t } = useI18n();
  const [name, setName] = useState(initialName);
  const [personaIds, setPersonaIds] = useState<string[]>(initialPersonaIds ?? []);
  const [allPersonas, setAllPersonas] = useState(initialPersonaIds === null);
  const trimmed = name.trim();
  const canSubmit = canSubmitForm({ pending, personasLoading, name, mode, personasLoadFailed, allPersonas, personaIds });

  const submitPersonaIds = (): string[] | null => {
    if (mode === 'edit' && personasLoadFailed) return initialPersonaIds;
    return allPersonas ? null : personaIds;
  };

  const togglePersona = (personaId: string, on: boolean): void => {
    setAllPersonas(false);
    setPersonaIds((current) =>
      on ? [...current, personaId] : current.filter((id) => id !== personaId),
    );
  };

  return (
    <form
      data-testid={mode === 'create' ? 'create-api-key-form' : 'edit-api-key-form'}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit) return;
        onSubmit({
          name: trimmed,
          personaIds: submitPersonaIds(),
        });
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
      </div>
      <PersonaPicker
        personas={personas}
        personasLoading={personasLoading}
        personasLoadFailed={personasLoadFailed}
        personaIds={personaIds}
        allPersonas={allPersonas}
        pending={pending}
        onToggle={togglePersona}
        onAllChange={setAllPersonas}
      />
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
