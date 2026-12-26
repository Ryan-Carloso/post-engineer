import 'server-only';

import {
  OAUTH_CONNECT_PROVIDERS,
  serverOAuthEnvPrefix,
  type OAuthConnectProvider,
} from '@/lib/contracts/providers';

export interface OAuthProviderConfig {
  configured: boolean;
  missingEnvVars: string[];
}

export interface OAuthProviderConfigMap {
  selfHosted: boolean;
  providers: Record<OAuthConnectProvider, OAuthProviderConfig>;
}

function credentialPresent(name: string): boolean {
  const value = process.env[name];
  return typeof value === 'string' && value.trim() !== '';
}

export function missingOAuthEnvVars(provider: OAuthConnectProvider): string[] {
  const prefix = serverOAuthEnvPrefix(provider);
  const idName = `${prefix}_CLIENT_ID`;
  const secretName = `${prefix}_CLIENT_SECRET`;
  const missing: string[] = [];
  if (!credentialPresent(idName)) missing.push(idName);
  if (!credentialPresent(secretName)) missing.push(secretName);
  return missing;
}

export function oauthProviderConfig(selfHosted: boolean): OAuthProviderConfigMap {
  const providers = {} as Record<OAuthConnectProvider, OAuthProviderConfig>;
  for (const provider of OAUTH_CONNECT_PROVIDERS) {
    const missing = missingOAuthEnvVars(provider);
    const configured = missing.length === 0;
    const missingEnvVars = selfHosted ? missing : [];
    providers[provider] = { configured, missingEnvVars };
  }
  return { selfHosted, providers };
}

export function oauthProviderConfigured(): Record<OAuthConnectProvider, boolean> {
  const configured = {} as Record<OAuthConnectProvider, boolean>;
  for (const provider of OAUTH_CONNECT_PROVIDERS) {
    configured[provider] = missingOAuthEnvVars(provider).length === 0;
  }
  return configured;
}
