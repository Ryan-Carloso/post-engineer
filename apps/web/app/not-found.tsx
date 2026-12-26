import type { Metadata } from 'next';
import { RootNotFound } from '@/components/root-not-found';
import { isSelfHosted } from '@/lib/self-hosted';

export const metadata: Metadata = {
  title: '404 — Post Engineer',
  robots: { index: false },
};

export default function NotFound() {
  return <RootNotFound selfHosted={isSelfHosted()} />;
}
