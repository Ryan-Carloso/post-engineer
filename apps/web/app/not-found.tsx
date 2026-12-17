import type { Metadata } from 'next';
import { NotFoundView } from '@/components/not-found-view';

export const metadata: Metadata = {
  title: '404 — Post Engineer',
  robots: { index: false },
};

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface">
      <NotFoundView signedIn={false} />
    </main>
  );
}
