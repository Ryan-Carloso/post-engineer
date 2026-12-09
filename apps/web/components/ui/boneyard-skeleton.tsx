'use client';

import { Skeleton } from 'boneyard-js/react';
import type { ReactNode } from 'react';
import { BONE_NAMES } from '@/bones/registry';
import { useMounted } from '@/hooks/use-mounted';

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
  name: string;
  loading: boolean;
  fallback: ReactNode;
  children?: ReactNode;
}): React.JSX.Element {
  const mounted = useMounted();
  if (!mounted) return <>{loading ? fallback : children}</>;
  const hasBones = (BONE_NAMES as readonly string[]).includes(name);
  return (
    <Skeleton name={name} loading={loading && !isBuildCapture()} fallback={hasBones ? null : fallback}>
      {children}
    </Skeleton>
  );
}
