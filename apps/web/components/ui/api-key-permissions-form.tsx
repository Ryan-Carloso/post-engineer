'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { CalendarClock, CheckCheck, FileText, Send, Upload, UserCheck } from 'lucide-react';
import PersonaAvatar from '@/components/persona-avatar';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import {
  DEFAULT_PERSONA_SCOPES,
  PIPELINE_SCOPES,
  type PipelineScope,
} from '@/lib/pipeline-contract';
import type { PersonaGrant } from '@/lib/pipeline-permissions';
import { INPUT_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';

export interface PermissionPersona {
  id: string;
  name: string;
  avatarUrl?: string;
  photoUrl?: string;
  aiLabel?: boolean;
}

const SCOPE_COPY: Record<PipelineScope, { title: TranslationKey; hint: TranslationKey; icon: typeof FileText }> = {
  'scripts:create': { title: 'apiKeys.scopeCreateTitle', hint: 'apiKeys.scopeCreateHint', icon: FileText },
  'videos:upload': { title: 'apiKeys.scopeUploadTitle', hint: 'apiKeys.scopeUploadHint', icon: Upload },
  approve: { title: 'apiKeys.scopeApproveTitle', hint: 'apiKeys.scopeApproveHint', icon: CheckCheck },
  schedule: { title: 'apiKeys.scopeScheduleTitle', hint: 'apiKeys.scopeScheduleHint', icon: CalendarClock },
  publish: { title: 'apiKeys.scopePublishTitle', hint: 'apiKeys.scopePublishHint', icon: Send },
};

export default function ApiKeyPermissionsForm({
  mode,
  personas,
  personasLoadFailed,
  initialName,
  initialGrants,
  pending,
  failed,
  onSubmit,
  onCancel,
}: {
  mode: 'create' | 'edit';
  personas: PermissionPersona[];
  personasLoadFailed: boolean;
  initialName: string;
  initialGrants: PersonaGrant[];
  pending: boolean;
  failed: boolean;
  onSubmit: (values: { name: string; personas: PersonaGrant[] }) => void;
  onCancel: () => void;
}): ReactNode {
  const { t } = useI18n();
  const [name, setName] = useState(initialName);
  const [grants, setGrants] = useState<PersonaGrant[]>(initialGrants);
  const [selectedId, setSelectedId] = useState<string | null>(initialGrants[0]?.personaId ?? personas[0]?.id ?? null);
  const selected = personas.find((persona) => persona.id === selectedId) ?? null;
  const selectedGrant = grants.find((grant) => grant.personaId === selectedId) ?? null;
  const granted = selectedGrant !== null && selectedGrant !== undefined;
  const autopilot = granted && !selectedGrant.requiresApproval;
  const trimmed = name.trim();
  const canSubmit = !pending && trimmed.length > 0 && (personas.length === 0 || grants.length > 0);

  const setGranted = (personaId: string, on: boolean): void => {
    setSelectedId(personaId);
    setGrants((current) => {
      if (!on) return current.filter((grant) => grant.personaId !== personaId);
      if (current.some((grant) => grant.personaId === personaId)) return current;
      return [...current, { personaId, scopes: [...DEFAULT_PERSONA_SCOPES], requiresApproval: true }];
    });
  };

  const toggleScope = (scope: PipelineScope, on: boolean): void => {
    if (selectedId === null || !granted) return;
    setGrants((current) => current.map((grant) => {
      if (grant.personaId !== selectedId) return grant;
      const scopes = on ? [...grant.scopes, scope] : grant.scopes.filter((item) => item !== scope);
      return { ...grant, scopes };
    }));
  };

  const toggleRequiresApproval = (on: boolean): void => {
    if (selectedId === null || !granted) return;
    setGrants((current) => current.map((grant) => (
      grant.personaId === selectedId ? { ...grant, requiresApproval: on } : grant
    )));
  };

  return (
    <form
      data-testid={mode === 'create' ? 'create-api-key-form' : 'edit-api-key-form'}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit) return;
        onSubmit({ name: trimmed, personas: grants });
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
      {personas.length === 0 ? (
        <p data-testid="api-key-personas-none" className="text-sm text-muted-text">
          {personasLoadFailed ? t('apiKeys.personasLoadError') : t('apiKeys.personasNone')}
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <div data-testid="api-key-persona-list" className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-text">{t('apiKeys.personasLabel')}</p>
            {personas.map((persona) => {
              const checked = grants.some((grant) => grant.personaId === persona.id);
              const active = persona.id === selectedId;
              return (
                <div
                  key={persona.id}
                  data-testid={`api-key-persona-${persona.id}`}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border bg-card px-3 py-2',
                    active ? 'border-brand' : 'border-line',
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    onClick={() => setSelectedId(persona.id)}
                  >
                    <PersonaAvatar name={persona.name} avatarUrl={persona.avatarUrl} photoUrl={persona.photoUrl} size={36} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-ink">{persona.name}</span>
                      <span className="block truncate text-xs text-muted-text">
                        {persona.aiLabel === true ? t('apiKeys.personaAi') : t('apiKeys.personaStandard')}
                      </span>
                    </span>
                  </button>
                  <input
                    type="checkbox"
                    data-testid={`api-key-persona-check-${persona.id}`}
                    checked={checked}
                    disabled={pending}
                    aria-label={persona.name}
                    onChange={(event) => setGranted(persona.id, event.target.checked)}
                  />
                </div>
              );
            })}
          </div>
          <div data-testid="api-key-permissions" className="rounded-xl border border-line bg-surface p-3">
            {selected === null ? (
              <p className="text-sm text-muted-text">{t('apiKeys.permissionsPick')}</p>
            ) : (
              <>
                <h3 className="text-sm font-semibold text-ink">{t('apiKeys.permissionsOf', { name: selected.name })}</h3>
                <p className="mt-1 text-xs text-muted-text">{t('apiKeys.permissionsHelp')}</p>
                <div className="mt-3 flex flex-col gap-2">
                  {PIPELINE_SCOPES.map((scope) => {
                    const copy = SCOPE_COPY[scope];
                    const Icon = copy.icon;
                    const on = selectedGrant?.scopes.includes(scope) === true;
                    return (
                      <div key={scope} className="flex items-center gap-3 rounded-lg border border-line bg-card px-3 py-2">
                        <Icon className="size-4 shrink-0 text-muted-text" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium text-ink">{t(copy.title)}</span>
                          <span className="block text-xs text-muted-text">{t(copy.hint)}</span>
                        </span>
                        <Switch
                          data-testid={`api-key-scope-${scope}`}
                          checked={on}
                          disabled={pending || !granted}
                          onCheckedChange={(next) => toggleScope(scope, next)}
                          aria-label={t(copy.title)}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center gap-3 rounded-lg border border-line bg-card px-3 py-2">
                  <UserCheck className="size-4 shrink-0 text-muted-text" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink">{t('apiKeys.requiresApprovalTitle')}</span>
                    <span className="block text-xs text-muted-text">{t('apiKeys.requiresApprovalHint')}</span>
                  </span>
                  <Switch
                    data-testid="api-key-requires-approval"
                    checked={selectedGrant?.requiresApproval === true}
                    disabled={pending || !granted}
                    onCheckedChange={toggleRequiresApproval}
                    aria-label={t('apiKeys.requiresApprovalTitle')}
                  />
                </div>
                {autopilot ? (
                  <p data-testid="api-key-autopilot-warning" className="mt-3 text-xs text-warning">{t('apiKeys.autopilotWarning')}</p>
                ) : null}
              </>
            )}
          </div>
        </div>
      )}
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
