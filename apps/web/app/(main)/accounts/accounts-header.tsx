'use client';

import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRefreshAccountProfilesMutation } from '@/lib/account-profile-refresh';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

type RefreshStatus = 'idle' | 'pending' | 'done' | 'error';

function refreshStatus(mutation: ReturnType<typeof useRefreshAccountProfilesMutation>): RefreshStatus {
  if (mutation.isPending) return 'pending';
  if (mutation.data === undefined) return 'idle';
  return mutation.data.success ? 'done' : 'error';
}

export function AccountsHeader(): React.ReactElement {
  const { t } = useI18n();
  const mutation = useRefreshAccountProfilesMutation();
  const status = refreshStatus(mutation);
  const refreshColumn = (
    <div className="flex w-full flex-col items-start gap-1 sm:w-auto sm:items-end">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-text hover:bg-sunken hover:text-ink"
        onClick={() => mutation.mutate()}
        disabled={status === 'pending'}
        data-testid="accounts-refresh-profiles"
      >
        <RefreshCw aria-hidden="true" className={cn(status === 'pending' && 'animate-spin')} />
        {t(status === 'pending' ? 'accounts.refreshingProfiles' : 'accounts.refreshProfiles')}
      </Button>
      <p
        role="status"
        aria-live="polite"
        className={cn('text-xs empty:hidden', status === 'error' ? 'text-destructive' : 'text-muted-text')}
      >
        {status === 'done' && t('accounts.refreshProfilesDone')}
        {status === 'error' && t('accounts.refreshProfilesError')}
      </p>
    </div>
  );
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-2xl font-semibold tracking-tight text-ink">{t('accounts.title')}</h2>
      {refreshColumn}
    </header>
  );
}
