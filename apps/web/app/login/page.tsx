'use client';

import { Suspense, useEffect, type ReactElement } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSignedIn } from '@/hooks/use-signed-in';
import { safeNext } from '@/lib/login-redirect';
import {
  LoginAgreeNote,
  LoginAuthNotice,
  LoginCard,
  LoginCardHeader,
  LoginDocumentTitle,
  LoginPasswordDisclosure,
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

function SignedInRedirect(): ReactElement | null {
  const signedIn = useSignedIn();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  useEffect(() => {
    if (!signedIn) return;
    router.replace(next ?? '/');
    router.refresh();
  }, [signedIn, next, router]);
  return null;
}

export default function Login() {
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <Suspense fallback={null}>
        <SignedInRedirect />
      </Suspense>
      <LoginDocumentTitle />
      <LoginTopBar />
      <main className="flex flex-1 items-center justify-center px-5 py-12">
        <LoginCard>
          <LoginCardHeader />
          <Suspense fallback={null}>
            <LoginAuthNotice />
          </Suspense>
          <Suspense fallback={null}>
            <OAuthLogin />
          </Suspense>
          <LoginPasswordDisclosure>
            <Suspense fallback={null}>
              <PasswordLogin />
            </Suspense>
          </LoginPasswordDisclosure>
          <LoginAgreeNote />
        </LoginCard>
      </main>
    </div>
  );
}
