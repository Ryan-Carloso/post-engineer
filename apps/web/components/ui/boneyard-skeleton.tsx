'use client';

import { Skeleton } from 'boneyard-js/react';
import type { ReactNode } from 'react';
import type { BONE_NAMES } from '@/bones/registry';
import '@/bones/registry';

function isBuildCapture(): boolean {
  if (typeof window === 'undefined') return false;
  return (window as { __BONEYARD_BUILD?: boolean }).__BONEYARD_BUILD === true;
}

export function BoneyardSkeleton({
  name,
  loading,
  fallback,
  children,
}: {
  name: (typeof BONE_NAMES)[number];
  loading: boolean;
  fallback: ReactNode;
  children?: ReactNode;
}): React.JSX.Element {
  return (
    <Skeleton name={name} loading={loading && !isBuildCapture()} fallback={fallback}>
      {children}
    </Skeleton>
  );
}
