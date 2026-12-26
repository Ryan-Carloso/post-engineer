'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { OAuthConnectProvider } from '@/lib/contracts/providers';

const OAuthConfiguredContext = createContext<Readonly<Record<OAuthConnectProvider, boolean>> | null>(null);
const WhopConfiguredContext = createContext<boolean | null>(null);

export function OAuthConfiguredProvider({
  configured,
  whopConfigured = null,
  children,
}: {
  configured: Record<OAuthConnectProvider, boolean> | null;
  whopConfigured?: boolean | null;
  children: ReactNode;
}): ReactNode {
  return (
    <OAuthConfiguredContext.Provider value={configured}>
      <WhopConfiguredContext.Provider value={whopConfigured}>{children}</WhopConfiguredContext.Provider>
    </OAuthConfiguredContext.Provider>
  );
}

export function useOAuthProviderConfigured(provider: OAuthConnectProvider): boolean {
  const configured = useContext(OAuthConfiguredContext);
  if (configured === null) return true;
  return configured[provider];
}

export function useWhopConfigured(): boolean {
  const configured = useContext(WhopConfiguredContext);
  if (configured === null) return true;
  return configured;
}
