import type { Metadata } from 'next';
import { NotFoundView } from '@/components/not-found-view';
import { SessionGate } from '@/components/session-gate';
import { isSelfHosted } from '@/lib/self-hosted';

export const metadata: Metadata = {
  title: '404 — Post Engineer',
  robots: { index: false },
};

export default function NotFound() {
  return (
    <SessionGate
      selfHosted={isSelfHosted()}
      scope="[not-found]"
      signedOutFrame={<main className="flex min-h-screen items-center justify-center bg-surface" />}
    >
      <NotFoundView />
    </SessionGate>
  );
}
