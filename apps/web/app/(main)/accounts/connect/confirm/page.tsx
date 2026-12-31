'use client';

import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { Button } from '@/components/ui/button';

interface PendingAccountOption {
  providerAccountId: string;
  accountName: string | null;
}

type PageState = 'loading' | 'ready' | 'expired' | 'error' | 'done' | 'cancelled';

function mirrorPopupResult(payload: Record<string, unknown>, flow: string | null): void {
  try {
    const opener = window.opener as Window | null;
    if (opener) opener.postMessage(payload, window.location.origin);
  } catch (openerError) {
    console.warn('OAuth confirmation opener could not be notified', openerError);
  }
  try {
    window.localStorage.setItem(
      'post-engineer.oauth-popup-result',
      JSON.stringify({ at: Date.now(), flowId: flow, payload }),
    );
  } catch (storageError) {
    console.warn('OAuth confirmation result could not be stored', storageError);
  }
}

function ConnectConfirmation(): ReactNode {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const state = searchParams.get('state');
  const flow = searchParams.get('flow');
  const missingState = state === null || state.trim() === '';
  const [pageState, setPageState] = useState<PageState>('loading');
  const [accounts, setAccounts] = useState<PendingAccountOption[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (state === null || state.trim() === '') return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const response = await fetch(`/api/account/connect/confirm?state=${encodeURIComponent(state)}`);
        const data: {
          success?: boolean;
          accounts?: PendingAccountOption[];
        } = await response.json();
        if (cancelled) return;
        if (!response.ok || !data.success || !Array.isArray(data.accounts) || data.accounts.length === 0) {
          setPageState(response.status === 410 ? 'expired' : 'error');
          return;
        }
        setAccounts(data.accounts);
        setPageState('ready');
      } catch {
        if (!cancelled) setPageState('error');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [state]);

  const act = useCallback(
    async (action: 'confirm' | 'cancel') => {
      if (state === null || submitting) return;
      setSubmitting(true);
      try {
        const response = await fetch('/api/account/connect/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state, action }),
        });
        const data: { success?: boolean; cancelled?: boolean; accounts?: PendingAccountOption[] } =
          await response.json();
        if (!response.ok || !data.success) {
          setPageState(response.status === 410 ? 'expired' : 'error');
          return;
        }
        if (action === 'cancel' || data.cancelled === true) {
          setPageState('cancelled');
          return;
        }
        mirrorPopupResult(
          { type: 'oauth-confirmation-success', accounts: data.accounts ?? accounts },
          flow,
        );
        setPageState('done');
        window.close();
      } catch {
        setPageState('error');
      } finally {
        setSubmitting(false);
      }
    },
    [accounts, flow, state, submitting],
  );

  if (missingState || pageState === 'expired') {
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="text-destructive">{t('accounts.connectConfirmExpired')}</p>
        <Link href="/accounts" className="text-sm font-semibold underline">{t('accounts.connectConfirmAccounts')}</Link>
      </div>
    );
  }
  if (pageState === 'loading') {
    return <p role="status" className="text-muted-text">{t('accounts.connectConfirmLoading')}</p>;
  }
  if (pageState === 'error') {
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="text-destructive">{t('accounts.connectConfirmFailed')}</p>
        <Link href="/accounts" className="text-sm font-semibold underline">{t('accounts.connectConfirmAccounts')}</Link>
      </div>
    );
  }
  if (pageState === 'done' || pageState === 'cancelled') {
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="text-success">
          {t(pageState === 'done' ? 'accounts.connectConfirmConnected' : 'accounts.connectConfirmCancelled')}
        </p>
        <Link href="/accounts" className="text-sm font-semibold underline">{t('accounts.connectConfirmAccounts')}</Link>
        <Button variant="ghost" type="button" onClick={() => window.close()} className="self-start rounded-lg border border-line px-3 py-2 text-sm">
          {t('accounts.connectConfirmClose')}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-text">{t('accounts.connectConfirmHint')}</p>
      <ul className="flex flex-col gap-2">
        {accounts.map((account) => (
          <li
            key={account.providerAccountId}
            className="flex items-center gap-3 rounded-xl border border-line p-3"
          >
            <span className="min-w-0 truncate font-semibold">
              {account.accountName !== null && account.accountName.trim() !== ''
                ? account.accountName
                : account.providerAccountId}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="ghost"
          type="button"
          disabled={submitting}
          onClick={() => void act('confirm')}
          className="self-start rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-on-ink disabled:opacity-50"
        >
          {submitting ? t('accounts.connectConfirmSaving') : t('accounts.connectConfirmSubmit')}
        </Button>
        <Button
          variant="ghost"
          type="button"
          disabled={submitting}
          onClick={() => void act('cancel')}
          className="self-start rounded-lg border border-line px-3 py-2 text-sm disabled:opacity-50"
        >
          {t('accounts.connectConfirmCancel')}
        </Button>
      </div>
    </div>
  );
}

function ConnectConfirmWithTitle(): ReactNode {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const provider = searchParams.get('provider');
  const title =
    provider !== null && provider.trim() !== ''
      ? t('accounts.connectConfirmTitle', { provider })
      : t('accounts.connectConfirmTitlePlain');
  return (
    <>
      <h1 className="text-xl font-bold">{title}</h1>
      <ConnectConfirmation />
    </>
  );
}

export default function ConnectConfirmPage(): ReactNode {
  const { t } = useI18n();
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-5 p-6">
      <Suspense fallback={<p role="status" className="text-muted-text">{t('accounts.connectConfirmLoading')}</p>}>
        <ConnectConfirmWithTitle />
      </Suspense>
    </main>
  );
}
