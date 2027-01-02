'use client';

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/lib/i18n/provider';
import { createSupabaseClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { LoginCard, LoginTopBar } from '../login/login-chrome';
import AppLogo from '@/components/ui/app-logo';
import { NewPasswordForm } from './new-password-form';

type State = 'checking' | 'ready' | 'expired' | 'failed';

export default function ResetPassword(): ReactElement {
  const { t } = useI18n();
  const router = useRouter();
  const supabase = useMemo(() => createSupabaseClient(), []);
  const [state, setState] = useState<State>('checking');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const check = async (): Promise<void> => {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (cancelled) return;
      if (sessionError !== null) {
        setState('failed');
        return;
      }
      setState(data.session !== null ? 'ready' : 'expired');
    };
    check().catch(() => {
      if (!cancelled) setState('failed');
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, attempt]);

  const goHome = (): void => {
    router.push('/');
    router.refresh();
  };

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <LoginTopBar />
      <main className="flex flex-1 items-center justify-center px-5 py-12">
        <LoginCard>
          <div className="mb-8 text-center">
            <AppLogo size={48} className="mx-auto rounded-xl" />
            <h1 className="mt-5 text-2xl font-semibold tracking-tight text-ink">
              {t('resetPassword.title')}
            </h1>
          </div>
          {state === 'expired' ? (
            <div className="grid gap-3">
              <p className="rounded-xl bg-brand-soft px-4 py-3 text-center text-sm font-medium text-destructive ring-1 ring-destructive/30">
                {t('resetPassword.expiredTitle')}
              </p>
              <p className="text-center text-sm text-ink-soft">{t('resetPassword.expiredBody')}</p>
              <Link
                href="/login"
                className="inline-flex h-12 items-center justify-center rounded-xl bg-brand px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-hover"
              >
                {t('resetPassword.backToLogin')}
              </Link>
            </div>
          ) : null}
          {state === 'failed' ? (
            <div className="grid gap-3">
              <p className="rounded-xl bg-brand-soft px-4 py-3 text-center text-sm font-medium text-destructive ring-1 ring-destructive/30">
                {t('resetPassword.checkFailedTitle')}
              </p>
              <p className="text-center text-sm text-ink-soft">{t('resetPassword.checkFailedBody')}</p>
              <Button
                type="button"
                className="h-12 w-full"
                onClick={() => {
                  setState('checking');
                  setAttempt((value) => value + 1);
                }}
              >
                {t('resetPassword.retryButton')}
              </Button>
              <Link
                href="/login"
                className="inline-flex h-12 items-center justify-center rounded-xl px-4 text-sm font-semibold text-ink transition-colors hover:bg-brand-soft"
              >
                {t('resetPassword.backToLogin')}
              </Link>
            </div>
          ) : null}
          {state === 'ready' ? (
            <NewPasswordForm supabase={supabase} onDone={goHome} />
          ) : null}
        </LoginCard>
      </main>
    </div>
  );
}
