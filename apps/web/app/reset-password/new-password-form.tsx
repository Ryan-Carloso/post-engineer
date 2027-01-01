import { useId, useState, type ChangeEvent, type FormEvent, type ReactElement } from 'react';
import { logClientError } from '@/lib/client-logger';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { revokeAllAccess } from '@/lib/revoke-access-client';
import type { createSupabaseClient } from '@/lib/supabase/client';
import { INPUT_CLASS } from '@/lib/ui';
import { Button } from '@/components/ui/button';
import { FieldLabel, InlineFieldError } from '@/components/ui/form-field';
import { RevokeAccessOption } from '@/components/ui/revoke-access-option';

type Supabase = ReturnType<typeof createSupabaseClient>;
type Step = 'password' | 'code' | 'revoke';

interface FieldProps {
  label: TranslationKey;
  value: string;
  onChange: (value: string) => void;
  code?: boolean;
}

function Field({ label, value, onChange, code = false }: FieldProps): ReactElement {
  const { t } = useI18n();
  const id = useId();
  return (
    <>
      <FieldLabel htmlFor={id}>{t(label)}</FieldLabel>
      <input
        id={id}
        type={code ? 'text' : 'password'}
        inputMode={code ? 'numeric' : undefined}
        autoComplete={code ? 'one-time-code' : 'new-password'}
        required
        value={value}
        onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value)}
        className={INPUT_CLASS}
      />
    </>
  );
}

async function savePassword(supabase: Supabase, password: string, code: string): Promise<'saved' | 'code_needed' | TranslationKey> {
  const nonce = code.trim();
  const { error } = await supabase.auth.updateUser(nonce === '' ? { password } : { password, nonce });
  if (!error) return 'saved';
  if (error.code === 'reauthentication_not_valid') return 'resetPassword.codeInvalid';
  if (error.code === 'reauthentication_needed') {
    const { error: sendError } = await supabase.auth.reauthenticate();
    if (!sendError) return 'code_needed';
  }
  logClientError('password reset save failed');
  return 'resetPassword.error';
}

export function NewPasswordForm({ supabase, onDone }: { supabase: Supabase; onDone: () => void }): ReactElement {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>('password');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [pending, setPending] = useState(false);

  const endAccess = async (): Promise<void> => {
    try {
      await revokeAllAccess();
      onDone();
    } catch {
      setStep('revoke');
      setError('resetPassword.revokeFailed');
      setPending(false);
    }
  };

  const save = async (): Promise<void> => {
    const result = await savePassword(supabase, password, code);
    if (result === 'saved') {
      await (revoking ? endAccess() : onDone());
      return;
    }
    if (result === 'code_needed') setStep('code');
    else setError(result);
    setPending(false);
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pending) return;
    setError(null);
    if (password !== confirm) {
      setError('resetPassword.mismatch');
      return;
    }
    setPending(true);
    await (step === 'revoke' ? endAccess() : save());
  };

  const submitLabel = step === 'revoke' ? t('resetPassword.revokeRetry') : t('resetPassword.button');

  return (
    <form className="grid gap-3" onSubmit={(event) => void onSubmit(event)}>
      {step === 'password' ? (
        <>
          <Field label="resetPassword.newPasswordLabel" value={password} onChange={setPassword} />
          <Field label="resetPassword.confirmLabel" value={confirm} onChange={setConfirm} />
          <RevokeAccessOption checked={revoking} disabled={pending} onChange={setRevoking} />
        </>
      ) : null}
      {step === 'code' ? (
        <>
          <p className="text-sm text-ink-soft">{t('resetPassword.codeHint')}</p>
          <Field label="resetPassword.codeLabel" value={code} onChange={setCode} code />
        </>
      ) : null}
      {error !== null ? <InlineFieldError className="mt-0" message={t(error)} /> : null}
      <Button type="submit" disabled={pending} className="mt-1 h-12 w-full">
        {pending ? t('resetPassword.pending') : submitLabel}
      </Button>
      {step === 'revoke' ? (
        <Button type="button" variant="ghost" disabled={pending} onClick={onDone} className="h-12 w-full">
          {t('resetPassword.continue')}
        </Button>
      ) : null}
    </form>
  );
}
