'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { LoadingCenter } from '@/components/ui/loading-center';

const DEFAULT_DELAY_MS = 200;

export function DeferredLoading({
  loading,
  label,
  delayMs = DEFAULT_DELAY_MS,
  className,
  children,
}: {
  loading: boolean;
  label: string;
  delayMs?: number;
  className?: string;
  children?: ReactNode;
}): ReactNode {
  const [pastDelay, setPastDelay] = useState(false);
  const [fadeIn] = useState(loading);

  useEffect(() => {
    if (!loading) return undefined;
    const timer = setTimeout(() => setPastDelay(true), delayMs);
    return () => {
      clearTimeout(timer);
      setPastDelay(false);
    };
  }, [loading, delayMs]);

  if (loading) return pastDelay ? <LoadingCenter label={label} className={className} /> : null;
  return <div className={fadeIn ? 'animate-fade-in' : undefined}>{children}</div>;
}
