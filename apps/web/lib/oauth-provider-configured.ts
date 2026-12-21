import 'server-only';

import { OAUTH_CONNECT_PROVIDERS, type OAuthConnectProvider } from '@/lib/contracts/providers';

const OAUTH_ENV_PREFIX = {
  youtube: 'GOOGLE',
  instagram: 'INSTAGRAM',
  linkedin: 'LINKEDIN',
  threads: 'THREADS',
  facebook: 'FACEBOOK',
  pinterest: 'PINTEREST',
  fanvue: 'FANVUE',
  kick: 'KICK',
  tumblr: 'TUMBLR',
  blogger: 'BLOGGER',
} as const satisfies Record<OAuthConnectProvider, string>;

function credentialPresent(name: string): boolean {
  const value = process.env[name];
  return typeof value === 'string' && value.trim() !== '';
}

export function oauthProviderConfigured(): Record<OAuthConnectProvider, boolean> {
  const configured = {} as Record<OAuthConnectProvider, boolean>;
  for (const provider of OAUTH_CONNECT_PROVIDERS) {
    const prefix = OAUTH_ENV_PREFIX[provider];
    configured[provider] = credentialPresent(`${prefix}_CLIENT_ID`) && credentialPresent(`${prefix}_CLIENT_SECRET`);
  }
  return configured;
}
