'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { UserCheck } from 'lucide-react';
import PersonaAvatar from '@/components/persona-avatar';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/lib/i18n/provider';
import type { ApprovalMode } from '@/lib/api-keys';
import { INPUT_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';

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
  approvalMode: ApprovalMode;
}

export default function ApiKeyPermissionsForm({
  mode,
  personas,
  personasLoading,
  personasLoadFailed,
  initialName,
  initialPersonaIds,
  initialApprovalMode,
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
  initialApprovalMode: ApprovalMode;
  pending: boolean;
  failed: boolean;
  onSubmit: (values: ApiKeyFormValues) => void;
  onCancel: () => void;
}): ReactNode {
  const { t } = useI18n();
  const [name, setName] = useState(initialName);
  const [personaIds, setPersonaIds] = useState<string[]>(initialPersonaIds ?? []);
  const [allPersonas, setAllPersonas] = useState(initialPersonaIds === null);
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>(initialApprovalMode);
  const trimmed = name.trim();
  const canSubmit =
    !pending &&
    !personasLoading &&
    trimmed.length > 0 &&
    (mode === 'edit' || !personasLoadFailed) &&
    (allPersonas || personaIds.length > 0 || (mode === 'edit' && personasLoadFailed));

  const submitPersonaIds = (): string[] | null => {
    if (mode === 'edit' && personasLoadFailed) return initialPersonaIds;
    return allPersonas ? null : personaIds;
  };

  const allPersonasToggle = (
    <div data-testid="api-key-all-personas-row" className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-ink">{t('apiKeys.scopeAll')}</span>
        <span className="block text-xs text-muted-text">{t('apiKeys.personasAllHint')}</span>
      </span>
      <Switch
        data-testid="api-key-all-personas"
        checked={allPersonas}
        disabled={pending}
        onCheckedChange={setAllPersonas}
        aria-label={t('apiKeys.scopeAll')}
      />
    </div>
  );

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
          approvalMode,
        });
      }}
    >
      <div>
        <label htmlFor="api-key-name-input" className="block text-xs font-medium text-ink-soft">{t('apiKeys.nameLabel')}</label>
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
      {personasLoading ? (
        <p data-testid="api-key-personas-loading" className="text-sm text-muted-text">
          {t('apiKeys.personasLoading')}
        </p>
      ) : personas.length === 0 ? (
        <div className="flex flex-col gap-2">
          <p data-testid="api-key-personas-none" className="text-sm text-muted-text">
            {personasLoadFailed ? t('apiKeys.personasLoadError') : t('apiKeys.personasNone')}
          </p>
          {personasLoadFailed ? null : allPersonasToggle}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-text">{t('apiKeys.personasLabel')}</p>
          <p className="text-xs text-muted-text">{t('apiKeys.personasHelp')}</p>
          {allPersonasToggle}
          <div data-testid="api-key-persona-list" className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1">
            {personas.map((persona) => {
              const checked = personaIds.includes(persona.id);
              return (
                <div
                  key={persona.id}
                  data-testid={`api-key-persona-${persona.id}`}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border bg-card px-3 py-2',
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
                    onChange={(event) => togglePersona(persona.id, event.target.checked)}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div data-testid="api-key-approval-mode" className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2">
        <UserCheck className="size-4 shrink-0 text-muted-text" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-ink">{t('apiKeys.approvalModeTitle')}</span>
          <span className="block text-xs text-muted-text">{t('apiKeys.approvalModeHint')}</span>
        </span>
        <Switch
          data-testid="api-key-requires-approval"
          checked={approvalMode === 'approval'}
          disabled={pending}
          onCheckedChange={(next) => setApprovalMode(next ? 'approval' : 'yolo')}
          aria-label={t('apiKeys.approvalModeTitle')}
        />
      </div>
      {approvalMode === 'yolo' ? (
        <p data-testid="api-key-autopilot-warning" className="text-xs text-warning">{t('apiKeys.autopilotWarning')}</p>
      ) : null}
      {failed ? (
        <p role="alert" data-testid={mode === 'create' ? 'create-api-key-error' : 'edit-api-key-error'} className="text-sm text-destructive">
          {t(mode === 'create' ? 'apiKeys.createError' : 'apiKeys.updateError')}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" data-testid="api-key-cancel" disabled={pending} onClick={onCancel} className="rounded-lg border border-line bg-card px-4 py-2 text-sm font-semibold text-ink">
          {t('apiKeys.cancel')}
        </Button>
        <Button type="submit" data-testid={mode === 'create' ? 'submit-create-key-btn' : 'save-api-key-btn'} disabled={!canSubmit} className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-on-ink disabled:opacity-50">
          {mode === 'create' ? t('apiKeys.createSubmit') : t('apiKeys.save')}
        </Button>
      </div>
    </form>
  );
}
