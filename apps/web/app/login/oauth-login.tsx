'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { createSupabaseClient } from '@/lib/supabase/client';
import { useI18n } from '@/lib/i18n/provider';
import { logClientError } from '@/lib/client-logger';
import {
  hostnameFromOrigin,
  resolveLoginRedirectUrl,
  safeNext,
  shouldShowOAuthDebug,
} from '@/lib/login-redirect';
import { useSearchParams } from 'next/navigation';

type OAuthProvider = 'github' | 'google';

const subscribeToOrigin = (): (() => void) => () => {};
const getBrowserOrigin = (): string => window.location.origin;
const getServerOrigin = (): null => null;

export const OAuthLogin = () => {
  const supabase = useMemo(() => createSupabaseClient(), []);
  const [pendingProvider, setPendingProvider] = useState<OAuthProvider | null>(null);
  const [oauthFailed, setOauthFailed] = useState(false);
  const next = safeNext(useSearchParams().get('next'));
  const { t } = useI18n();
  const origin = useSyncExternalStore(subscribeToOrigin, getBrowserOrigin, getServerOrigin);
  const hostname = hostnameFromOrigin(origin);

  const debugRedirectTo =
    origin !== null && hostname !== null && shouldShowOAuthDebug(hostname)
      ? resolveLoginRedirectUrl(hostname, origin, next)
      : null;

  const handleOAuthLogin = async (provider: OAuthProvider) => {
    if (pendingProvider !== null) return;
    setOauthFailed(false);
    setPendingProvider(provider);
    const redirectTo = resolveLoginRedirectUrl(
      window.location.hostname,
      window.location.origin,
      next,
    );
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo },
    });

    if (error) {
      logClientError(`${provider} OAuth error:`, error);
      setOauthFailed(true);
      setPendingProvider(null);
    }
  };

  return (
    <>
      {oauthFailed && (
        <p role="alert" data-testid="oauth-error" className="mb-4 rounded-lg bg-destructive-soft px-3 py-2 text-sm text-destructive">
          {t('login.oauthError')}
        </p>
      )}
      <LoginButton
        provider="google"
        disabled={pendingProvider !== null}
        redirecting={pendingProvider === 'google'}
        onLogin={handleOAuthLogin}
      />
      <LoginButton
        provider="github"
        disabled={pendingProvider !== null}
        redirecting={pendingProvider === 'github'}
        onLogin={handleOAuthLogin}
      />
      {debugRedirectTo !== null ? (
        <p
          data-testid="oauth-redirect-debug"
          className="mt-4 font-mono text-[11px] leading-relaxed break-all text-faint"
        >
          {t('login.oauthRedirectDebug')}: {debugRedirectTo}
        </p>
      ) : null}
    </>
  );
};

const LoginButton = ({
  provider,
  disabled,
  redirecting,
  onLogin,
}: {
  provider: OAuthProvider;
  disabled: boolean;
  redirecting: boolean;
  onLogin: (provider: OAuthProvider) => void;
}) => {
  const { t } = useI18n();
  const providerLabelKey = provider === 'google' ? 'login.googleButton' : 'login.githubButton';
  const buttonLabel = redirecting ? t('login.redirecting') : t(providerLabelKey);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onLogin(provider)}
      className="mt-3 flex w-full items-center justify-center gap-3 rounded-2xl border border-hairline bg-card px-4 py-3.5 text-sm font-semibold text-ink shadow-[0_1px_3px_rgba(20,32,51,0.05)] transition-all first-of-type:mt-0 hover:-translate-y-px hover:border-line hover:shadow-[0_6px_16px_rgba(20,32,51,0.08)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 sm:text-base"
    >
      {provider === 'google' ? <GoogleMark /> : <GithubMark />}
      <span>{buttonLabel}</span>
    </button>
  );
};

const GoogleMark = () => (
  <svg className="size-5" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
    <path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84z" />
    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
  </svg>
);

const GithubMark = () => (
  <svg className="size-5 text-ink" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fillRule="evenodd"
      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      clipRule="evenodd"
    />
  </svg>
);
