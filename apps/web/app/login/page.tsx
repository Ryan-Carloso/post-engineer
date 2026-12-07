'use client';

import ThemeSwitcher from '@/components/theme-switcher';
import GithubStarPrompt from '@/components/github-star-prompt';
import { Suspense, useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { createSupabaseClient } from '@/lib/supabase/client';
import { isOwnVercelPreviewHost } from '@/lib/vercel-preview-host';
import { isSafeNextPath } from '@/lib/safe-next-path';
import { useI18n } from '@/lib/i18n/provider';
import { LOCALES } from '@/lib/i18n';
import { BoltIcon } from '@/lib/ui';
import AppLogo from '@/components/ui/app-logo';
import { ArrowRight, CalendarDays, ChartBar } from 'lucide-react';
import { logClientError } from '@/lib/client-logger';

export default function Login() {
  return (
    <div className="flex min-h-screen">
      <LoginHero />
      <section className="relative flex flex-1 flex-col bg-surface">
        <LoginTopBar />
        <div className="flex flex-1 items-center justify-center px-5 py-12">
          <LoginCard>
            <LoginCardHeader />
            <Suspense fallback={null}>
              <LoginAuthNotice />
            </Suspense>
            <Suspense fallback={null}>
              <OAuthLogin />
            </Suspense>
            <LoginAgreeNote />
          </LoginCard>
        </div>
        <LoginBottomBar />
      </section>
      <GithubStarPrompt />
    </div>
  );
}

export const safeNext = (value: string | null): string | null => (isSafeNextPath(value) ? value : null);

export const PROD_AUTH_CALLBACK = 'https://post-engineer.com/auth/callback';
const LOCAL_AUTH_CALLBACK = 'http://localhost:3434/auth/callback';

export function resolveLoginRedirectUrl(
  hostname: string,
  origin: string,
  next: string | null,
): string {
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
  if (isLocal) {
    return `${PROD_AUTH_CALLBACK}?next=${encodeURIComponent(LOCAL_AUTH_CALLBACK)}`;
  }
  if (isOwnVercelPreviewHost(hostname)) {
    return `${PROD_AUTH_CALLBACK}?next=${encodeURIComponent(`${origin}/auth/callback`)}`;
  }
  return next ? `${PROD_AUTH_CALLBACK}?next=${encodeURIComponent(next)}` : PROD_AUTH_CALLBACK;
}

export function shouldShowOAuthDebug(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    isOwnVercelPreviewHost(hostname)
  );
}

const subscribeToOrigin = (): (() => void) => () => {};
const getBrowserOrigin = (): string => window.location.origin;
const getServerOrigin = (): null => null;

export function hostnameFromOrigin(origin: string | null): string | null {
  if (origin === null) return null;
  try {
    return new URL(origin).hostname;
  } catch {
    return null;
  }
}

type OAuthProvider = 'github' | 'google';

const OAuthLogin = () => {
  const supabase = useMemo(() => createSupabaseClient(), []);
  const [pendingProvider, setPendingProvider] = useState<OAuthProvider | null>(null);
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
      setPendingProvider(null);
    }
  };

  return (
    <>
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

const LoginHero = () => {
  const { t } = useI18n();
  const features = [
    { titleKey: 'feature1Title' as const, hintKey: 'feature1Hint' as const, icon: <BoltIcon /> },
    { titleKey: 'feature2Title' as const, hintKey: 'feature2Hint' as const, icon: <CalendarDays className="size-5 text-[#ff6b64]" /> },
    { titleKey: 'feature3Title' as const, hintKey: 'feature3Hint' as const, icon: <ChartBar className="size-5 text-[#ff6b64]" /> },
  ];
  return (
    <aside className="relative hidden w-[52%] flex-col justify-between overflow-hidden bg-[#0d1220] p-12 lg:flex xl:p-16">
      <div
        className="opacity-0.16 pointer-events-none absolute -top-40 right-0 size-[480px] rounded-full bg-brand blur-3xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-52 -left-24 size-[440px] rounded-full bg-[#3b2a7a] opacity-25 blur-3xl"
        aria-hidden="true"
      />

      <div className="relative flex items-center gap-2.5">
        <AppLogo size={40} className="rounded-xl shadow-[0_6px_20px_rgba(255,84,76,0.35)]" />
        <span className="text-xl font-bold tracking-[-0.02em] text-white">Post Engineer</span>
      </div>

      <div className="relative max-w-lg">
        <span className="inline-flex rounded-full bg-card/[0.07] px-4 py-1.5 text-xs font-semibold text-[#ff8a85] ring-1 ring-white/10">
          {t('login.heroBadge')}
        </span>
        <h1 className="leading-1.1 mt-6 text-[42px] font-extrabold tracking-tight text-white xl:text-5xl">
          {t('login.heroTitle')}{' '}
          <span className="bg-linear-to-r from-[#ff6b64] to-[#ff8a85] bg-clip-text text-transparent">
            {t('login.heroTitleAccent')}
          </span>
        </h1>
        <p className="mt-5 text-lg leading-relaxed text-white/60">
          {t('login.heroDescription')}
        </p>

        <ul className="mt-10 space-y-6">
          {features.map((feature) => (
            <li key={feature.titleKey} className="flex items-center gap-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand/15 ring-1 ring-brand/25 [&>svg]:size-5">
                {feature.icon}
              </span>
              <div>
                <p className="font-semibold text-white">{t(`login.${feature.titleKey}`)}</p>
                <p className="text-sm text-white/55">{t(`login.${feature.hintKey}`)}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="relative flex items-center gap-2 text-[#ff8a85]">
        <p className="text-lg font-medium italic">{t('login.heroNote')}</p>
      </div>
    </aside>
  );
};

const LoginTopBar = () => {
  const { t, locale, setLocale } = useI18n();
  return (
    <div className="flex items-center justify-end gap-4 px-8 pt-7">
      <ThemeSwitcher className="p-0.5" />
      <div className="flex items-center gap-0.5 rounded-lg bg-card p-0.5 ring-1 ring-hairline">
        {LOCALES.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => setLocale(option.value)}
            aria-pressed={option.value === locale}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors min-h-0 ${
              option.value === locale
                ? 'bg-ink text-on-ink'
                : 'text-muted-text hover:text-ink'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted-text">
        {t('login.noAccount')}{' '}
        <Link
          href="/login"
          className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
        >
          {t('login.createAccount')}
          <ArrowRight className="size-3.5" />
        </Link>
      </p>
    </div>
  );
};

const LoginCard = ({ children }: { children: React.ReactNode }) => (
  <div className="w-full max-w-md rounded-3xl border border-hairline bg-card p-8 shadow-[0_20px_60px_rgba(20,32,51,0.08)] sm:p-10">
    {children}
  </div>
);

const LoginCardHeader = () => {
  const { t } = useI18n();
  return (
    <div className="mb-8 text-center">
      <div className="flex items-center justify-center gap-2.5">
        <AppLogo size={40} className="rounded-xl shadow-[0_8px_20px_rgba(255,84,76,0.35)]" />
        <span className="text-xl font-bold tracking-[-0.02em] text-ink">Post Engineer</span>
      </div>
      <h2 className="mt-6 text-3xl font-bold tracking-tight text-ink">
        {t('login.title')}
      </h2>
      <p className="mx-auto mt-2.5 max-w-xs text-sm leading-relaxed text-muted-text">
        {t('login.subtitle')}
      </p>
    </div>
  );
};

const LoginAuthNotice = () => {
  const { t } = useI18n();
  const error = useSearchParams().get('error');
  if (error !== 'auth' && error !== 'cancelled') return null;
  const cancelled = error === 'cancelled';
  return (
    <p
      role="alert"
      className={`mb-5 rounded-xl px-4 py-3 text-center text-sm font-medium ${
        cancelled
          ? 'bg-surface text-muted-text ring-1 ring-hairline'
          : 'bg-brand-soft text-destructive ring-1 ring-[#ffd9d6]'
      }`}
    >
      {t(cancelled ? 'login.cancelled' : 'login.authError')}
    </p>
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

const LoginAgreeNote = () => {
  const { t } = useI18n();
  return (
    <p className="mt-7 border-t border-sunken pt-6 text-center text-xs leading-relaxed text-faint">
      {t('login.agreePrefix')}{' '}
      <Link href="/terms" className="font-medium text-brand hover:underline">
        {t('footer.terms')}
      </Link>{' '}
      {t('login.agreeAnd')}{' '}
      <Link href="/privacy" className="font-medium text-brand hover:underline">
        {t('footer.privacy')}
      </Link>
      .
    </p>
  );
};

const LoginBottomBar = () => {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-3 px-8 pb-7 text-xs text-faint sm:flex-row sm:justify-between">
      <p>{t('footer.rights', { year: new Date().getFullYear() })}</p>
      <div className="flex items-center gap-5">
        <Link href="/privacy" className="hover:text-ink">{t('footer.privacy')}</Link>
        <Link href="/terms" className="hover:text-ink">{t('footer.terms')}</Link>
        <a href="mailto:madebyryandev@gmail.com" className="hover:text-ink">
          {t('footer.support')}
        </a>
      </div>
    </div>
  );
};
