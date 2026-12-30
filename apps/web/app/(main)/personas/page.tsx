'use client';

import { useMemo, useState } from 'react';
import { usePersonaListQuery, useSocialAccountsQuery, type PersonaRecord } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { LoadingCenter } from '@/components/ui/loading-center';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { SocialAccountsLoadError } from '@/components/ui/social-accounts-section';
import { useAccountListErrorTelemetry } from '@/lib/account-card-telemetry';
import { accountOption, type AccountOption } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { isSocialProvider, type PublicAccountItem } from '@/lib/providers/registry';
import { PlusIcon } from '@/lib/ui';
import { AccountsSection } from '../accounts/accounts-section';
import { PinterestBoardDialog } from '../accounts/pinterest-board-dialog';
import { RefreshProfilesButton } from '../accounts/refresh-profiles-button';
import { NewPersonaCard } from './new-persona-card';
import type { ChannelAccounts, PendingConnection } from './persona-networks';
import { PersonasList } from './personas-sections';

export default function ChannelsPage() {
  const { t } = useI18n();
  const [creating, setCreating] = useState(false);
  const personasQuery = usePersonaListQuery();
  const personas = personasQuery.data;
  return (
    <div className="space-y-8">
      <PageHeader
        title={t('nav.channels')}
        actions={(
          <>
            <RefreshProfilesButton />
            <Button type="button" variant="outline" disabled={personas === undefined || creating || personas.length === 0} onClick={() => setCreating(true)}>
              <PlusIcon />
              {t('personas.createNew')}
            </Button>
          </>
        )}
      />
      {personasQuery.isError ? (
        <EmptyState
          tone="error"
          titleAs="h2"
          title={t('personas.loadError')}
          description={t('personas.loadErrorHint')}
          action={(
            <Button type="button" disabled={personasQuery.isFetching} onClick={() => void personasQuery.refetch()}>{t('personas.tryAgain')}</Button>
          )}
        />
      ) : null}
      {personas === undefined && !personasQuery.isError ? <LoadingCenter label={t('loading.page')} /> : null}
      {personas === undefined ? null : <Channels personas={personas} creating={creating} onNewPersonaClose={() => setCreating(false)} />}
    </div>
  );
}

function unassignedAccounts(connected: readonly PublicAccountItem[], personas: readonly PersonaRecord[]): AccountOption[] {
  return connected.map(accountOption).filter(({ provider, id }) => (
    !isSocialProvider(provider) || !personas.some((persona) => persona.boundAccounts?.[provider].includes(id))
  ));
}

function Channels({ personas, creating, onNewPersonaClose }: { personas: PersonaRecord[]; creating: boolean; onNewPersonaClose: () => void }) {
  const { t } = useI18n();
  const accountsQuery = useSocialAccountsQuery();
  useAccountListErrorTelemetry(accountsQuery.error?.message ?? null);
  const [pending, setPending] = useState<PendingConnection | null>(null);
  const connected = accountsQuery.data?.accounts;
  const channels = useMemo<ChannelAccounts | null>(() => (
    connected === undefined ? null : { connected, unassigned: unassignedAccounts(connected, personas), pending, setPending }
  ), [connected, personas, pending]);
  return (
    <>
      {channels === null && accountsQuery.isError ? (
        <SocialAccountsLoadError message={t('accounts.loadError')} retryLabel={t('accounts.tryAgain')} onRetry={() => void accountsQuery.refetch()} />
      ) : null}
      {channels === null && !accountsQuery.isError ? <LoadingCenter label={t('accounts.loading')} /> : null}
      <div id="networks" className="scroll-mt-24 space-y-5">
        {channels !== null && (creating || personas.length === 0)
          ? <NewPersonaCard first={personas.length === 0} channels={channels} onClose={onNewPersonaClose} />
          : null}
        <PersonasList personas={personas} channels={channels} />
      </div>
      {channels === null ? null : <AccountsSection accounts={channels.unassigned} connected={channels.connected} />}
      <PinterestBoardDialog />
    </>
  );
}
