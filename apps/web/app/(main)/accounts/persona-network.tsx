'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { AccountTileContext } from '@/components/account-tile';
import { ProviderIcon } from '@/components/provider-icon';
import { Button } from '@/components/ui/button';
import { InlineFieldError } from '@/components/ui/form-field';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import type { SocialProvider } from '@/lib/providers/registry';
import { SpinnerIcon } from '@/lib/ui';
import type { PersonaNetworkSlot } from './persona-network-slot';

const CHIP_CLASS = 'h-11 max-w-full rounded-full border border-dashed border-faint bg-card pr-4 pl-3 text-ink hover:border-ink hover:bg-surface';

interface PersonaNetworkProps<Account> {
  slot: PersonaNetworkSlot;
  provider: SocialProvider;
  accounts: readonly { id: string; account: Account }[];
  renderAccount: (account: Account, onRemove: (accountId: string, label: string) => void) => ReactNode;
  onDisconnect: (accountId: string, label: string) => void;
  onConnect: () => void;
  connectError: string | null;
  disconnectError: string | null;
  connecting: boolean;
  unavailableMessage: string | null;
  dialog: ReactNode;
}

export function PersonaNetwork<Account>(props: PersonaNetworkProps<Account>): ReactNode {
  return props.slot.view === 'accounts' ? <BoundAccounts {...props} /> : <MissingNetwork {...props} />;
}

function BoundAccounts<Account>({
  slot,
  provider,
  accounts,
  renderAccount,
  onDisconnect,
  connectError,
  disconnectError,
  dialog,
}: PersonaNetworkProps<Account>): ReactNode {
  const { t } = useI18n();
  const bound = accounts.filter(({ id }) => slot.accounts[provider].includes(id));
  const error = connectError ?? disconnectError;
  const removeLabel = slot.canUnbind
    ? t('personas.removeNetwork', { network: PROVIDER_LABELS[provider], name: slot.personaName })
    : null;
  const tile = useMemo(() => ({ removeLabel }), [removeLabel]);
  return (
    <AccountTileContext.Provider value={tile}>
      {bound.map(({ account }) => renderAccount(account, (accountId, label) => {
        if (slot.canUnbind) slot.onUnbind(provider, accountId);
        else onDisconnect(accountId, label);
      }))}
      {error === null ? null : <div className="col-span-full"><InlineFieldError data-testid="network-error" className="mt-0" message={error} /></div>}
      {dialog}
    </AccountTileContext.Provider>
  );
}

function useFinishedConnecting(connecting: boolean): boolean {
  const [state, setState] = useState({ connecting, finished: false });
  if (state.connecting !== connecting) setState({ connecting, finished: !connecting });
  return state.finished;
}

function MissingNetwork<Account>({
  slot,
  provider,
  onConnect,
  connectError,
  connecting,
  unavailableMessage,
  dialog,
}: PersonaNetworkProps<Account>): ReactNode {
  const { t } = useI18n();
  const unavailableId = useId();
  const finished = useFinishedConnecting(connecting);
  const network = PROVIDER_LABELS[provider];
  const nothingNew = finished && connectError === null && slot.waitingFor === provider;
  return (
    <>
      {slot.unassigned.filter((account) => account.provider === provider).map((account) => (
        <Button
          key={account.id}
          type="button"
          variant="ghost"
          className={CHIP_CLASS}
          aria-label={t('personas.useAccountIn', { network, account: account.label, name: slot.personaName })}
          onClick={() => slot.onBind(provider, account.id)}
        >
          <Plus aria-hidden className="text-muted-text" />
          <ProviderIcon provider={provider} />
          <span className="truncate rounded-full bg-success-soft px-2 py-0.5 text-xs text-success" data-ui-diff-mask="">
            {t('personas.useAccount', { account: account.label })}
          </span>
        </Button>
      ))}
      <Button
        type="button"
        variant="ghost"
        className={CHIP_CLASS}
        disabled={connecting || unavailableMessage !== null}
        title={unavailableMessage ?? undefined}
        aria-label={t('personas.addNetwork', { network, name: slot.personaName })}
        aria-describedby={unavailableMessage === null ? undefined : unavailableId}
        onClick={() => {
          slot.onConnect(provider);
          onConnect();
        }}
      >
        {connecting ? <SpinnerIcon /> : <Plus aria-hidden className="text-muted-text" />}
        <ProviderIcon provider={provider} />
        {network}
      </Button>
      {unavailableMessage === null ? null : <span id={unavailableId} data-testid="provider-not-configured" className="sr-only">{unavailableMessage}</span>}
      {connectError === null ? null : <div className="basis-full"><InlineFieldError className="mt-0" message={connectError} /></div>}
      {nothingNew ? <p role="status" className="basis-full text-sm text-muted-text">{t('personas.noNewAccount', { network, name: slot.personaName })}</p> : null}
      {dialog}
    </>
  );
}
