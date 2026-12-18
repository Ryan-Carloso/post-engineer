'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/ui/app-shell';
import { createSupabaseClient } from '@/lib/supabase/client';
import Link from 'next/link';
import { PublicFrame } from '@/components/ui/public-frame';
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
    <PublicFrame mainClassName="w-full flex-1 px-4 pt-6 pb-16 sm:px-6 md:px-8 md:pt-10 lg:px-10">
      <div className="mx-auto mb-6 w-full max-w-375">
        <Link href="/" className="text-sm text-muted-text hover:text-ink">
          ← Post Engineer
        </Link>
      </div>
      <ViewerProvider signedIn={false}>{children}</ViewerProvider>
    </PublicFrame>
  );
}
