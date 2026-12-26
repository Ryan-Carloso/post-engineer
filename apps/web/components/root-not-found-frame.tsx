import type { PropsWithChildren, ReactNode } from 'react';
import type { DynamicOptionsLoadingProps } from 'next/dynamic';

export function RootNotFoundFrame({ children }: PropsWithChildren<Partial<DynamicOptionsLoadingProps>>): ReactNode {
  return <main className="flex min-h-screen items-center justify-center bg-surface">{children}</main>;
}
