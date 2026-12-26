'use client';

import type { ReactNode } from 'react';
import { NotFoundView } from '@/components/not-found-view';
import { RootNotFoundFrame } from '@/components/root-not-found-frame';
import { SessionGate } from '@/components/session-gate';

export function RootNotFoundContent({ selfHosted }: { selfHosted: boolean }): ReactNode {
  return (
    <SessionGate selfHosted={selfHosted} scope="[not-found]" signedOutFrame={<RootNotFoundFrame />}>
      <NotFoundView />
    </SessionGate>
  );
}
