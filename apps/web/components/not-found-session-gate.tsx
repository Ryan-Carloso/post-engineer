'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/ui/app-shell';
import { NotFoundView } from '@/components/not-found-view';
import { createSupabaseClient } from '@/lib/supabase/client';

export function NotFoundSessionGate({ selfHosted }: { selfHosted: boolean }): React.ReactElement {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const resolveViewer = async (): Promise<void> => {
      const { data, error } = await createSupabaseClient().auth.getClaims();
      if (cancelled) return;
      if (error !== null && error.name !== 'AuthSessionMissingError') {
        console.error('[not-found] getClaims failed, rendering signed out', {
          message: error.message,
        });
      }
      const subject: unknown = data?.claims.sub;
      setSignedIn(error === null && typeof subject === 'string' && subject.length > 0);
    };
    resolveViewer().catch((error: unknown) => {
      if (cancelled) return;
      console.error('[not-found] getClaims threw, rendering signed out', error);
    });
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
