'use client';

import { AppShell } from '@/components/ui/app-shell';
import { NotFoundView } from '@/components/not-found-view';
import { useSessionSignedIn } from '@/hooks/use-session-signed-in';
import { logSessionError } from '@/lib/auth-error';

export function NotFoundSessionGate({ selfHosted }: { selfHosted: boolean }): React.ReactElement {
  const signedIn = useSessionSignedIn((error) => logSessionError('[not-found]', error));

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
