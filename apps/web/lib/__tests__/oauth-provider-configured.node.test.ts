import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { OAUTH_CONNECT_PROVIDERS, type OAuthConnectProvider } from '@/lib/contracts/providers';
import { oauthProviderConfig, oauthProviderConfigured } from '@/lib/oauth-provider-configured';

const PREFIX: Record<OAuthConnectProvider, string> = {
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
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('oauthProviderConfigured', () => {
  it('returns only booleans and never the credential values', () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'super-secret-client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'super-secret-value');
    const flags = oauthProviderConfigured();
    expect(Object.keys(flags).sort()).toEqual([...OAUTH_CONNECT_PROVIDERS].sort());
    expect(Object.values(flags).every((value) => typeof value === 'boolean')).toBe(true);
    expect(JSON.stringify(flags)).not.toContain('super-secret');
    expect(flags.youtube).toBe(true);
    expect(flags.instagram).toBe(false);
    expect(flags).not.toHaveProperty('bluesky');
    expect(flags).not.toHaveProperty('telegram');
  });

  it('requires both the client id and the client secret', () => {
    for (const provider of OAUTH_CONNECT_PROVIDERS) {
      vi.stubEnv(`${PREFIX[provider]}_CLIENT_ID`, `${provider}-id`);
      vi.stubEnv(`${PREFIX[provider]}_CLIENT_SECRET`, `${provider}-secret`);
    }
    vi.stubEnv('PINTEREST_CLIENT_SECRET', '   ');
    vi.stubEnv('FANVUE_CLIENT_ID', '');
    const flags = oauthProviderConfigured();
    expect(flags.youtube).toBe(true);
    expect(flags.linkedin).toBe(true);
    expect(flags.threads).toBe(true);
    expect(flags.facebook).toBe(true);
    expect(flags.instagram).toBe(true);
    expect(flags.pinterest).toBe(false);
    expect(flags.fanvue).toBe(false);
    expect(flags.kick).toBe(true);
    expect(flags.tumblr).toBe(true);
    expect(flags.blogger).toBe(true);
  });

  it('names missing env vars only for self-hosted, never credential values', () => {
    vi.stubEnv('BLOGGER_CLIENT_ID', '');
    vi.stubEnv('BLOGGER_CLIENT_SECRET', 'super-secret-value');
    const hosted = oauthProviderConfig(false);
    expect(hosted.selfHosted).toBe(false);
    expect(hosted.providers.blogger).toEqual({ configured: false, missingEnvVars: [] });
    expect(JSON.stringify(hosted)).not.toContain('BLOGGER_CLIENT_ID');
    const selfHosted = oauthProviderConfig(true);
    expect(selfHosted.selfHosted).toBe(true);
    expect(selfHosted.providers.blogger).toEqual({ configured: false, missingEnvVars: ['BLOGGER_CLIENT_ID'] });
    expect(JSON.stringify(selfHosted)).not.toContain('super-secret-value');
  });
});
