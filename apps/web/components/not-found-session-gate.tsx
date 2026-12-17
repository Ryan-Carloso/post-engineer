'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/ui/app-shell';
import { NotFoundView } from '@/components/not-found-view';
import { createSupabaseClient } from '@/lib/supabase/client';
import { logSessionError } from '@/lib/auth-error';

export function NotFoundSessionGate({ selfHosted }: { selfHosted: boolean }): React.ReactElement {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    createSupabaseClient()
      .auth.getClaims()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error !== null && error.name !== 'AuthSessionMissingError') logSessionError('[not-found]', error);
        const subject: unknown = data?.claims.sub;
        setSignedIn(error === null && typeof subject === 'string' && subject.length > 0);
      })
      .catch((error: unknown) => logSessionError('[not-found]', error));
    return () => {
      cancelled = true;
    };
  }, []);

  if (signedIn) {
    return (
      <AppShell selfHosted={selfHosted}>
        <NotFoundView signedIn />
      </AppShell>
    );
  }
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface">
      <NotFoundView signedIn={false} />
    </main>
  );
}
