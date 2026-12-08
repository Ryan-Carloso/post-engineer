'use client';

import { useId, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { logClientError } from '@/lib/client-logger';
import { safeNext } from '@/lib/login-redirect';
import { useI18n } from '@/lib/i18n/provider';
import { createSupabaseClient } from '@/lib/supabase/client';

export function PasswordLogin(): ReactElement {
  const { t } = useI18n();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const supabase = useMemo(() => createSupabaseClient(), []);
  const emailId = useId();
  const passwordId = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (signInError) {
      logClientError('password sign-in failed');
      setError(t('login.passwordError'));
      setPending(false);
      return;
    }
    router.push(next ?? '/');
    router.refresh();
  };

  return (
    <form className="mt-4 grid gap-3" onSubmit={(event) => void onSubmit(event)}>
      <label htmlFor={emailId} className="text-sm font-medium text-ink-soft">
        {t('login.emailLabel')}
      </label>
      <input
        id={emailId}
        type="email"
        autoComplete="username"
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className="w-full rounded-lg border border-line bg-card px-3.5 py-2.5 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-ink/10"
      />
      <label htmlFor={passwordId} className="text-sm font-medium text-ink-soft">
        {t('login.passwordLabel')}
      </label>
      <input
        id={passwordId}
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        className="w-full rounded-lg border border-line bg-card px-3.5 py-2.5 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-ink/10"
      />
      {error !== null ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="mt-1 flex w-full items-center justify-center rounded-2xl bg-ink px-4 py-3.5 text-sm font-semibold text-on-ink disabled:cursor-not-allowed disabled:opacity-50 sm:text-base"
      >
        {pending ? t('login.passwordPending') : t('login.passwordButton')}
      </button>
    </form>
  );
}
