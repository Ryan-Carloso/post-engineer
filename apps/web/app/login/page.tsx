'use client';

import { Suspense } from 'react';
import GithubStarPrompt from '@/components/github-star-prompt';
import { isPasswordLoginEnabled } from '@/lib/password-login';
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
            {isPasswordLoginEnabled() ? (
              <Suspense fallback={null}>
                <PasswordLogin />
              </Suspense>
            ) : null}
            <LoginAgreeNote />
          </LoginCard>
        </div>
        <LoginBottomBar />
      </section>
      <GithubStarPrompt />
    </div>
  );
}
