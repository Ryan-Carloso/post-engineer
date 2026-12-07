'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { OAuthConnectProvider } from '@/lib/contracts/providers';

const OAuthConfiguredContext = createContext<Readonly<Record<OAuthConnectProvider, boolean>> | null>(null);

export function OAuthConfiguredProvider({
  configured,
  children,
}: {
  configured: Record<OAuthConnectProvider, boolean> | null;
  children: ReactNode;
}): ReactNode {
  return <OAuthConfiguredContext.Provider value={configured}>{children}</OAuthConfiguredContext.Provider>;
}

export function useOAuthProviderConfigured(provider: OAuthConnectProvider): boolean {
  const configured = useContext(OAuthConfiguredContext);
  if (configured === null) return true;
  return configured[provider];
}
