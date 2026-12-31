'use client';

import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createPersona } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { SectionHeader } from '@/components/ui/section-header';
import { surfaceAppErrorMessage } from '@/lib/errors';
import { PERSONA_NAME_MAX_LENGTH } from '@/lib/contracts/persona-limits';
import { useI18n } from '@/lib/i18n/provider';
import { emptyPersonaDefaultAccounts, totalBoundAccounts, type PersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import type { SocialProvider } from '@/lib/providers/registry';
import { INPUT_CLASS, SpinnerIcon } from '@/lib/ui';
import { queueStarPromptAfterFirstPersona } from '../persona/persona-submit';
import { PersonaNetworks, type ChannelAccounts } from './persona-networks';
import { changeBinding, connectedBinding } from './use-persona-binding';

const FORM_ID = 'new-persona-form';
const DRAFT_ID = 'new-persona';

function personaForm(name: string, accounts: PersonaDefaultAccounts): FormData {
  const formData = new FormData();
  formData.append('name', name);
  formData.append('publishingAccounts', JSON.stringify(accounts));
  formData.append('aiLabel', 'false');
  return formData;
}

export function NewPersonaCard({ first, channels, onClose }: { first: boolean; channels: ChannelAccounts; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [draft, setDraft] = useState(emptyPersonaDefaultAccounts);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accounts = useMemo(() => connectedBinding(draft, channels.connected), [draft, channels.connected]);

  const change = useCallback((provider: SocialProvider, accountId: string, bound: boolean) => {
    setDraft((current) => changeBinding(current, { provider, accountId, bound }));
    setError(null);
  }, []);
  const onBind = useCallback((provider: SocialProvider, accountId: string) => change(provider, accountId, true), [change]);
  const onUnbind = useCallback((provider: SocialProvider, accountId: string) => change(provider, accountId, false), [change]);

  const create = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (saving) return;
    const trimmed = name.trim();
    if (trimmed === '') {
      setError(t('persona.errName'));
      return;
    }
    if (trimmed.length > PERSONA_NAME_MAX_LENGTH) {
      setError(t('persona.errNameTooLong', { max: PERSONA_NAME_MAX_LENGTH }));
      return;
    }
    if (totalBoundAccounts(accounts) === 0) {
      setError(t('personas.newNeedsNetwork'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const personasBefore = queryClient.getQueryData<unknown>(['persona-list']);
      const result = await createPersona(personaForm(trimmed, accounts));
      if (!result.success) {
        setError(result.error ?? t('persona.errServer'));
        return;
      }
      queueStarPromptAfterFirstPersona(personasBefore);
      await queryClient.invalidateQueries({ queryKey: ['persona-list'] });
      onClose();
    } catch (failure) {
      setError(surfaceAppErrorMessage(failure, t('persona.errServer')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card as="section" aria-label={t('personas.createNew')} className="space-y-5 border-ink" data-testid="new-persona">
      <SectionHeader title={t(first ? 'personas.emptyTitle' : 'personas.createNew')} description={first ? t('personas.emptyHint') : undefined} />
      <form id={FORM_ID} onSubmit={(event) => void create(event)} className="max-w-md">
        <FieldLabel htmlFor="new-persona-name">{t('persona.name')}</FieldLabel>
        <input
          id="new-persona-name"
          type="text"
          autoComplete="off"
          value={name}
          placeholder={t('persona.namePlaceholder')}
          className={INPUT_CLASS}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
        />
      </form>
      <PersonaNetworks
        ownerId={DRAFT_ID}
        name={name.trim() === '' ? t('personas.createNew') : name.trim()}
        accounts={accounts}
        channels={channels}
        keepOne={false}
        onBind={onBind}
        onUnbind={onUnbind}
      />
      {error === null ? null : <InlineFieldError message={error} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" form={FORM_ID} disabled={saving}>
          {saving ? <SpinnerIcon /> : null}
          {t('persona.submit')}
        </Button>
        {first ? null : <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>{t('personas.cancel')}</Button>}
      </div>
    </Card>
  );
}
