'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import ThemeSwitcher from '@/components/theme-switcher';
import { useI18n } from '@/lib/i18n/provider';
import { LOCALES } from '@/lib/i18n';
import { BoltIcon } from '@/lib/ui';
import AppLogo from '@/components/ui/app-logo';
import { ArrowRight, CalendarDays, ChartBar } from 'lucide-react';

export const LoginHero = () => {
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

export const LoginTopBar = () => {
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

export const LoginCard = ({ children }: { children: ReactNode }) => (
  <div className="w-full max-w-md rounded-3xl border border-hairline bg-card p-8 shadow-[0_20px_60px_rgba(20,32,51,0.08)] sm:p-10">
    {children}
  </div>
);

export const LoginPasswordDisclosure = ({ children }: { children: ReactNode }) => {
  const { t } = useI18n();
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-sm font-medium text-ink-soft hover:text-ink">
        {t('login.otherMethodsToggle')}
      </summary>
      {children}
    </details>
  );
};

export const LoginCardHeader = () => {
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

export const LoginAuthNotice = () => {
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

export const LoginAgreeNote = () => {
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

export const LoginBottomBar = () => {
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
