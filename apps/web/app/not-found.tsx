import type { Metadata } from 'next';
import { NotFoundSessionGate } from '@/components/not-found-session-gate';
import { isSelfHosted } from '@/lib/self-hosted';

export const metadata: Metadata = {
  title: '404 — Post Engineer',
  robots: { index: false },
};

export default function NotFound() {
  return <NotFoundSessionGate selfHosted={isSelfHosted()} />;
}
