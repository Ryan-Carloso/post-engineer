'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import ThemeSwitcher from '@/components/theme-switcher';
import { useI18n } from '@/lib/i18n/provider';
import { LocaleSwitcher } from '@/components/ui/locale-switcher';
import AppLogo from '@/components/ui/app-logo';
import { DocumentTitle } from '@/components/ui/document-title';

export const LoginDocumentTitle = () => {
  const { t } = useI18n();
  return <DocumentTitle title={`${t('login.title')} — Post Engineer`} />;
};

export const LoginTopBar = () => (
  <div className="flex items-center justify-end gap-4 px-5 pt-5 sm:px-8">
    <ThemeSwitcher className="p-0.5" />
    <LocaleSwitcher />
  </div>
);

export const LoginCard = ({ children }: { children: ReactNode }) => (
  <div className="w-full max-w-sm">{children}</div>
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
      <AppLogo size={48} className="mx-auto rounded-xl" />
      <h1 className="mt-5 text-2xl font-semibold tracking-tight text-ink">
        {t('login.title')}
      </h1>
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
          : 'bg-brand-soft text-destructive ring-1 ring-destructive/30'
      }`}
    >
      {t(cancelled ? 'login.cancelled' : 'login.authError')}
    </p>
  );
};

export const LoginAgreeNote = () => {
  const { t } = useI18n();
  return (
    <p className="mt-7 text-center text-xs leading-relaxed text-faint">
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
