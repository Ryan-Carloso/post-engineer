'use client';

import type { ReactNode } from 'react';
import { NotFoundView } from '@/components/not-found-view';
import { SessionGate } from '@/components/session-gate';

export function RootNotFoundContent({ selfHosted }: { selfHosted: boolean }): ReactNode {
  return (
    <SessionGate
      selfHosted={selfHosted}
      scope="[not-found]"
      signedOutFrame={<main className="flex min-h-screen items-center justify-center bg-surface" />}
    >
      <NotFoundView />
    </SessionGate>
  );
}
