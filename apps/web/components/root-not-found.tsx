'use client';

import dynamic from 'next/dynamic';

export const RootNotFound = dynamic(
  () => import('@/components/root-not-found-content').then((module) => module.RootNotFoundContent),
  { loading: () => <main className="flex min-h-screen items-center justify-center bg-surface" /> },
);
