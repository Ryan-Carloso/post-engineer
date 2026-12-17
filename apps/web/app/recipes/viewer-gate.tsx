'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/ui/app-shell';
import { createSupabaseClient } from '@/lib/supabase/client';
import PublicPromptsFrame from './components/public-prompts-frame';
import { ViewerProvider } from './viewer-context';

export default function ViewerGate({
  selfHosted,
  children,
}: {
  selfHosted: boolean;
  children: React.ReactNode;
}): React.ReactElement {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const resolveViewer = async (): Promise<void> => {
      const { data, error } = await createSupabaseClient().auth.getClaims();
      if (cancelled) return;
      if (error !== null && error.name !== 'AuthSessionMissingError') {
        console.error('[recipes] getClaims failed, rendering public frame', {
          message: error.message,
        });
      }
      const subject: unknown = data?.claims.sub;
      setSignedIn(error === null && typeof subject === 'string' && subject.length > 0);
    };
    resolveViewer().catch((error: unknown) => {
      if (cancelled) return;
      console.error('[recipes] getClaims threw, rendering public frame', error);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (signedIn) {
    return (
      <AppShell selfHosted={selfHosted}>
        <ViewerProvider signedIn>{children}</ViewerProvider>
      </AppShell>
    );
  }
  return (
    <PublicPromptsFrame>
      <ViewerProvider signedIn={false}>{children}</ViewerProvider>
    </PublicPromptsFrame>
  );
}
