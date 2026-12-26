'use client';

import { useId, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { logClientError } from '@/lib/client-logger';
import { safeNext } from '@/lib/login-redirect';
import { useI18n } from '@/lib/i18n/provider';
import { createSupabaseClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { shake } from '@/lib/motion';
import { INPUT_CLASS } from '@/lib/ui';

export function PasswordLogin(): ReactElement {
  const { t } = useI18n();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const supabase = useMemo(() => createSupabaseClient(), []);
  const emailId = useId();
  const passwordId = useId();
  const passwordRef = useRef<HTMLInputElement>(null);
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
      shake(passwordRef.current);
      return;
    }
    router.push(next ?? '/');
    router.refresh();
  };

  return (
    <form className="mt-4 grid gap-3" onSubmit={(event) => void onSubmit(event)}>
      <FieldLabel htmlFor={emailId}>
        {t('login.emailLabel')}
      </FieldLabel>
      <input
        id={emailId}
        type="email"
        autoComplete="username"
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className={INPUT_CLASS}
      />
      <FieldLabel htmlFor={passwordId}>
        {t('login.passwordLabel')}
      </FieldLabel>
      <input
        ref={passwordRef}
        id={passwordId}
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        className={INPUT_CLASS}
      />
      {error !== null ? (
        <InlineFieldError className="mt-0" message={error} />
      ) : null}
      <Button
        type="submit"
        disabled={pending}
        className="mt-1 h-12 w-full"
      >
        {pending ? t('login.passwordPending') : t('login.passwordButton')}
      </Button>
    </form>
  );
}
