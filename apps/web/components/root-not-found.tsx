'use client';

import dynamic from 'next/dynamic';
import { RootNotFoundFrame } from '@/components/root-not-found-frame';

export const RootNotFound = dynamic(
  () => import('@/components/root-not-found-content').then((module) => module.RootNotFoundContent),
  { loading: RootNotFoundFrame },
);
