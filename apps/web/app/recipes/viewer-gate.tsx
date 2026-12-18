'use client';

import { AppShell } from '@/components/ui/app-shell';
import Link from 'next/link';
import { PublicFrame } from '@/components/ui/public-frame';
import { useSessionSignedIn } from '@/hooks/use-session-signed-in';
import { ViewerProvider } from './viewer-context';

export default function ViewerGate({
  selfHosted,
  children,
}: {
  selfHosted: boolean;
  children: React.ReactNode;
}): React.ReactElement {
  const signedIn = useSessionSignedIn((error, thrown) => {
    if (thrown) {
      console.error('[recipes] getClaims threw, rendering public frame', error);
    } else {
      const message =
        error instanceof Error
          ? error.message
          : String((error as { message?: unknown }).message ?? error);
      console.error('[recipes] getClaims failed, rendering public frame', { message });
    }
  });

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
