'use client';

import { cloneElement, createContext, useContext, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { AppShell } from '@/components/ui/app-shell';
import { createSupabaseClient } from '@/lib/supabase/client';
import { logSessionError } from '@/lib/auth-error';

const SignedInContext = createContext(false);

export function useSignedIn(): boolean {
  return useContext(SignedInContext);
}

export function SignedInProvider({ signedIn, children }: { signedIn: boolean; children: ReactNode }): ReactNode {
  return <SignedInContext.Provider value={signedIn}>{children}</SignedInContext.Provider>;
}

interface SessionGateProps {
  selfHosted: boolean;
  scope: string;
  signedOutFrame: ReactElement<{ children?: ReactNode }>;
  children: ReactNode;
}

export function SessionGate({ selfHosted, scope, signedOutFrame, children }: SessionGateProps): ReactNode {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const loadSession = async (): Promise<void> => {
      try {
        const { data, error } = await createSupabaseClient().auth.getClaims();
        if (cancelled) return;
        if (error !== null && error.name !== 'AuthSessionMissingError') logSessionError(scope, error);
        const subject: unknown = data?.claims.sub;
        setSignedIn(error === null && typeof subject === 'string' && subject.length > 0);
      } catch (error: unknown) {
        if (!cancelled) logSessionError(scope, error);
      }
    };
    void loadSession();
    return () => {
      cancelled = true;
    };
  }, [scope]);

  const content = <SignedInProvider signedIn={signedIn}>{children}</SignedInProvider>;
  if (signedIn) return <AppShell selfHosted={selfHosted}>{content}</AppShell>;
  return cloneElement(signedOutFrame, {}, <>{signedOutFrame.props.children}{content}</>);
}
