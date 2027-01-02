'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import ConfirmDialog from '@/components/ui/confirm-dialog';
import {
  useDisconnectAccountMutation,
  type DisconnectableProvider,
  type DisconnectAccountResult,
} from '@/lib/api';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { reportAccountDisconnectFailed } from '@/lib/account-card-telemetry';
import { useI18n } from '@/lib/i18n/provider';

export function errorLabel(t: ReturnType<typeof useI18n>['t'], count: number): string {
  return t(count === 1 ? 'accounts.accountWithIssue' : 'accounts.accountsWithIssues', { count });
}

interface PendingDisconnect {
  providerAccountId: string;
  label: string;
}

export function useDisconnectFlow(provider: DisconnectableProvider): {
  disconnectError: string | null;
  onDisconnect: (providerAccountId: string, label: string) => void;
  dialog: ReactNode;
} {
  const { t } = useI18n();
  const disconnect = useDisconnectAccountMutation(provider);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingDisconnect | null>(null);

  const onDisconnect = (providerAccountId: string, label: string): void => {
    setDisconnectError(null);
    setPending({ providerAccountId, label });
  };

  const confirm = (): void => {
    if (pending === null || disconnect.isPending) return;
    void handleDisconnect(t, disconnect, provider, pending.providerAccountId, setDisconnectError)
      .finally(() => setPending(null));
  };

  const dialog = (
    <ConfirmDialog
      tone="destructive"
      open={pending !== null}
      onClose={() => { if (!disconnect.isPending) setPending(null); }}
      onConfirm={confirm}
      pending={disconnect.isPending}
      detail={pending?.label ?? ''}
      title={t('accounts.disconnectQuestion')}
      body={t('accounts.disconnectBody')}
      cancelLabel={t('accounts.disconnectCancel')}
      confirmLabel={t('accounts.disconnectConfirm')}
    />
  );

  return { disconnectError, onDisconnect, dialog };
}

function disconnectMessage(
  t: ReturnType<typeof useI18n>['t'],
  provider: DisconnectableProvider,
  result: DisconnectAccountResult,
): string | null {
  if (result.stillScheduled !== undefined) {
    const posts = { network: PROVIDER_LABELS[provider], count: result.stillScheduled.length };
    return t(result.success ? 'accounts.disconnectedPostsRemain' : 'accounts.disconnectPostsRemain', posts);
  }
  return result.success ? null : t('accounts.disconnectError');
}

async function handleDisconnect(
  t: ReturnType<typeof useI18n>['t'],
  disconnect: { mutateAsync: (input: { providerAccountId: string }) => Promise<DisconnectAccountResult> },
  provider: DisconnectableProvider,
  providerAccountId: string,
  onError: (message: string) => void,
): Promise<void> {
  try {
    const result = await disconnect.mutateAsync({ providerAccountId });
    if (!result.success) {
      reportAccountDisconnectFailed(provider, 'rejected');
    }
    const message = disconnectMessage(t, provider, result);
    if (message !== null) onError(message);
  } catch {
    reportAccountDisconnectFailed(provider, 'threw');
    onError(t('accounts.disconnectError'));
  }
}
