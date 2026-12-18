'use client';

import { useEffect } from 'react';
import { INPUT_CLASS } from '@/lib/ui';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { usePersonaStore } from '@/lib/store';
import { usePersonaIdentityCardQuery } from '@/lib/persona-identity-card-api';
import { cardToText } from '@/lib/persona-identity-card-form';
import { IDENTITY_CARD_MAX_BYTES } from '@/lib/contracts/persona-identity-card';
import { FieldHint, FieldLabel } from '@/components/ui/form-field';
import { PersonaSectionShell } from './persona-section-shell';

export function PersonaIdentityCardSection({ personaId }: { personaId: string | null }) {
  const { t } = useI18n();
  const query = usePersonaIdentityCardQuery(personaId);
  const text = usePersonaStore((s) => s.identityCardDraft);
  const isSubmitting = usePersonaStore((s) => s.isSubmitting);
  const storedText = query.isSuccess ? cardToText(query.data) : null;

  useEffect(() => {
    usePersonaStore.getState().resetIdentityCard();
  }, [personaId]);

  useEffect(() => {
    if (!query.isSuccess) return;
    usePersonaStore.getState().applyServerIdentityCard(cardToText(query.data));
  }, [personaId, query.isSuccess, query.dataUpdatedAt, query.data]);

  const disabled = isSubmitting || (personaId !== null && storedText === null && !query.isError) || query.isError;
  return (
    <PersonaSectionShell
      testId="persona-identity-card"
      errorField="identity-card"
      sectionLabel={t('identityCard.sectionLabel')}
      title={t('identityCard.title')}
      note={t('identityCard.note')}
      headerExtra={(
        <>
          <p className="mt-2 text-xs leading-5 text-muted-text" data-testid="identity-card-consent">
            {t('identityCard.consent')}
          </p>
          <p className="mt-2 text-xs leading-5 text-muted-text">{t('identityCard.limitHint')}</p>
        </>
      )}
      loadingText={personaId !== null && storedText === null && !query.isError ? t('identityCard.loading') : null}
      loadErrorText={t('identityCard.loadError')}
      isError={query.isError}
      isFetching={query.isFetching}
      onRetry={() => void query.refetch()}
      showContent
    >
      <FieldLabel>
        {t('identityCard.descriptionLabel')}
        <textarea
          className={cn(INPUT_CLASS, 'min-h-44 resize-y font-mono text-xs leading-5')}
          maxLength={IDENTITY_CARD_MAX_BYTES}
          value={text}
          disabled={disabled}
          placeholder={t('identityCard.descriptionPlaceholder')}
          data-testid="identity-card-text"
          onChange={(event) => usePersonaStore.getState().setIdentityCardText(event.target.value)}
        />
      </FieldLabel>
      <FieldHint className="mt-0">{t('identityCard.descriptionHint')}</FieldHint>
    </PersonaSectionShell>
  );
}
