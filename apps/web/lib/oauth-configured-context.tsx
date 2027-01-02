'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { OAuthConnectProvider } from '@/lib/contracts/providers';

interface OAuthProviderConfigEntry {
  configured: boolean;
  missingEnvVars: string[];
}

export interface OAuthProviderConfigValue {
  selfHosted: boolean;
  providers: Record<OAuthConnectProvider, OAuthProviderConfigEntry>;
}

const OAuthConfiguredContext = createContext<OAuthProviderConfigValue | null>(null);
const WhopConfiguredContext = createContext<boolean | null>(null);

export function OAuthConfiguredProvider({
  configured,
  whopConfigured = null,
  children,
}: {
  configured: OAuthProviderConfigValue | null;
  whopConfigured?: boolean | null;
  children: ReactNode;
}): ReactNode {
  return (
    <OAuthConfiguredContext.Provider value={configured}>
      <WhopConfiguredContext.Provider value={whopConfigured}>{children}</WhopConfiguredContext.Provider>
    </OAuthConfiguredContext.Provider>
  );
}

export function useOAuthProviderConfig(provider: OAuthConnectProvider): {
  configured: boolean;
  selfHosted: boolean;
  missingEnvVars: string[];
} {
  const value = useContext(OAuthConfiguredContext);
  if (value === null) {
    const configured = true;
    const selfHosted = false;
    const missingEnvVars: string[] = [];
    return { configured, selfHosted, missingEnvVars };
  }
  const entry = value.providers[provider];
  const configured = entry?.configured ?? false;
  const selfHosted = value.selfHosted ?? false;
  const missingEnvVars = entry !== undefined ? entry.missingEnvVars : [];
  return { configured, selfHosted, missingEnvVars };
}

export function useSelfHosted(): boolean {
  return useContext(OAuthConfiguredContext)?.selfHosted ?? false;
}

export function useWhopConfigured(): boolean {
  const configured = useContext(WhopConfiguredContext);
  if (configured === null) return true;
  return configured;
}
