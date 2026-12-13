'use client';

import { Suspense } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import {
  LoginAgreeNote,
  LoginAuthNotice,
  LoginBottomBar,
  LoginCard,
  LoginCardHeader,
  LoginHero,
  LoginTopBar,
} from './login-chrome';
import { OAuthLogin } from './oauth-login';
import { PasswordLogin } from './password-login';

export {
  hostnameFromOrigin,
  PROD_AUTH_CALLBACK,
  resolveLoginRedirectUrl,
  safeNext,
  shouldShowOAuthDebug,
} from '@/lib/login-redirect';

export default function Login() {
  const { t } = useI18n();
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
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium text-ink-soft hover:text-ink">
                {t('login.otherMethodsToggle')}
              </summary>
              <Suspense fallback={null}>
                <PasswordLogin />
              </Suspense>
            </details>
            <LoginAgreeNote />
          </LoginCard>
        </div>
        <LoginBottomBar />
      </section>
    </div>
  );
}
