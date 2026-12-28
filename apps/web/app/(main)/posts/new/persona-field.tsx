'use client';

import Link from 'next/link';

import { useI18n } from '@/lib/i18n/provider';
import { SelectField } from '@/components/ui/select';
import { DashedNotice } from '@/components/ui/note';
import { FieldLabel } from '@/components/ui/form-field';
import { Card } from '@/components/ui/card';
import type { PersonaRecord } from '@/lib/persona-record';
import { personaKitHref } from '@/lib/persona-kit';

export function PersonaField({
  personas,
  loading,
  value,
  boundCount,
  disabled,
  error = false,
  onRetry,
  onChange,
}: {
  personas: PersonaRecord[];
  loading: boolean;
  value: string | null;
  boundCount: number | null;
  disabled: boolean;
  error?: boolean;
  onRetry?: () => void;
  onChange: (personaId: string | null) => void;
}) {
  const { t } = useI18n();
  const empty = boundCount === 0;
  const noPersonas = !loading && personas.length === 0;

  return (
    <Card as="section" data-testid="composer-persona">
      <FieldLabel htmlFor="composer-persona">
        {t('composer.personaLabel')}
      </FieldLabel>
      <SelectField
        id="composer-persona"
        value={value ?? ''}
        disabled={disabled || loading}
        onValueChange={(next) => onChange(next === '' ? null : next)}
        options={[
          { value: '', label: t('composer.personaNone') },
          ...personas.map((persona) => ({ value: persona.id, label: persona.name })),
        ]}
        className="mt-1.5"
      />
      {error ? (
        <DashedNotice className="mt-2">
          <p role="alert" data-testid="composer-persona-error" className="text-xs font-medium text-destructive">
            {t('composer.personaLoadError')}
          </p>
          {onRetry !== undefined && (
            <button
              type="button"
              data-testid="composer-persona-retry"
              onClick={onRetry}
              className="mt-1 text-xs font-semibold text-accent underline"
            >
              {t('composer.retry')}
            </button>
          )}
        </DashedNotice>
      ) : null}
      {noPersonas && !error ? (
        <DashedNotice className="mt-2">
          <p className="text-xs font-medium text-destructive">{t('composer.personaEmpty')}</p>
          <Link
            href="/personas"
            className="mt-1 inline-block text-xs font-semibold text-accent underline"
          >
            {t('composer.personaCreateAction')}
          </Link>
        </DashedNotice>
      ) : null}
      {empty && !noPersonas ? (
        <DashedNotice className="mt-2">
          <p className="text-xs font-medium text-destructive">{t('composer.personaNoBound')}</p>
          <Link
            href={value ? personaKitHref(value) : '/personas'}
            className="mt-1 inline-block text-xs font-semibold text-accent underline"
          >
            {t('composer.personaNoBoundAction')}
          </Link>
        </DashedNotice>
      ) : null}
    </Card>
  );
}
