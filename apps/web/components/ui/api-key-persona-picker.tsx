'use client';

import { useState, type ReactNode } from 'react';
import PersonaAvatar from '@/components/persona-avatar';
import { CheckboxTileGroup } from '@/components/ui/checkbox';
import { RadioCardGroup } from '@/components/ui/radio-group';
import { useI18n } from '@/lib/i18n/provider';
import { INPUT_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';

type PersonaScope = 'all' | 'selected';

export interface PickerPersona {
  id: string;
  name: string;
  avatarUrl?: string;
  photoUrl?: string;
}

function searchable(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

export function isScopeValid(value: string[] | null): boolean {
  return value === null || value.length > 0;
}

export default function ApiKeyPersonaPicker({
  idPrefix,
  personas,
  loadFailed,
  value,
  onChange,
  disabled,
}: {
  idPrefix: string;
  personas: PickerPersona[];
  loadFailed: boolean;
  value: string[] | null;
  onChange: (next: string[] | null) => void;
  disabled: boolean;
}): ReactNode {
  const { t } = useI18n();
  const [search, setSearch] = useState('');

  if (personas.length === 0) {
    return (
      <p data-testid={`${idPrefix}-personas-none`} className="text-xs text-muted-text">
        {loadFailed ? t('apiKeys.personasLoadError') : t('apiKeys.personasNone')}
      </p>
    );
  }

  const restricted = value !== null;
  const query = searchable(search);
  const shown = query === '' ? personas : personas.filter((persona) => searchable(persona.name).includes(query));

  return (
    <fieldset disabled={disabled} className="flex flex-col gap-2">
      <legend className="block text-xs font-medium text-ink-soft">{t('apiKeys.personasLabel')}</legend>
      <RadioCardGroup<PersonaScope>
        name={`${idPrefix}-scope`}
        value={restricted ? 'selected' : 'all'}
        onValueChange={(scope) => onChange(scope === 'all' ? null : [])}
        disabled={disabled}
        aria-label={t('apiKeys.personasLabel')}
        className="mt-2 sm:grid-cols-2"
        options={[
          {
            value: 'all',
            label: t('apiKeys.personasAll'),
            hint: t('apiKeys.personasAllHint'),
            testId: `${idPrefix}-scope-all`,
          },
          { value: 'selected', label: t('apiKeys.personasSelected'), testId: `${idPrefix}-scope-selected` },
        ]}
      />
      {restricted ? (
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface/40 p-3">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('apiKeys.personasSearch')}
            aria-label={t('apiKeys.personasSearch')}
            data-testid={`${idPrefix}-persona-search`}
            className={cn(INPUT_CLASS, 'mt-0')}
          />
          {shown.length === 0 ? (
            <p data-testid={`${idPrefix}-persona-search-empty`} className="px-1 py-2 text-sm text-muted-text">
              {t('apiKeys.personasSearchEmpty')}
            </p>
          ) : null}
          <CheckboxTileGroup
            name={`${idPrefix}-personas`}
            value={value}
            onValueChange={onChange}
            disabled={disabled}
            aria-label={t('apiKeys.personasSelected')}
            data-testid={`${idPrefix}-persona-list`}
            options={shown.map((persona) => ({
              value: persona.id,
              label: persona.name,
              icon: (
                <PersonaAvatar
                  avatarUrl={persona.avatarUrl}
                  photoUrl={persona.photoUrl}
                  name={persona.name}
                  size={32}
                  className="ring-1"
                />
              ),
              testId: `${idPrefix}-persona-${persona.id}`,
            }))}
          />
          {value.length === 0 ? (
            <p className="text-xs text-muted-text">{t('apiKeys.personasSelectedHint')}</p>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}
