import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  ACCOUNT_PROVIDERS,
  DIRECT_CONNECT_PROVIDERS,
  OAUTH_CONNECT_PROVIDERS,
  PROVIDER_CONNECT_REQUIREMENT,
  WEB_ONLY_CONNECT_PROVIDERS,
} from '@/lib/contracts/providers';
import { oauthProviderConfig } from '@/lib/oauth-provider-configured';

const REQUIREMENT_KINDS = ['server-oauth', 'user-credential', 'user-instance'];

describe('provider connect requirement declaration', () => {
  it('declares a connect requirement for every account provider, kick included', () => {
    expect(Object.keys(PROVIDER_CONNECT_REQUIREMENT).sort()).toEqual([...ACCOUNT_PROVIDERS].sort());
    for (const provider of ACCOUNT_PROVIDERS) {
      const requirement = PROVIDER_CONNECT_REQUIREMENT[provider];
      expect(REQUIREMENT_KINDS).toContain(requirement.kind);
      expect(requirement.displayName.length).toBeGreaterThan(0);
      if (requirement.kind === 'server-oauth') {
        expect(requirement.envPrefix).toMatch(/^[A-Z]+$/);
      }
      if (requirement.kind === 'user-credential') {
        expect(requirement.credentialField.length).toBeGreaterThan(0);
      }
      if (requirement.kind === 'user-instance') {
        expect(requirement.instanceField.length).toBeGreaterThan(0);
      }
    }
  });

  it('derives the connect lists from the declaration with no provider left over', () => {
    const serverOAuth = ACCOUNT_PROVIDERS.filter(
      (provider) => PROVIDER_CONNECT_REQUIREMENT[provider].kind === 'server-oauth',
    );
    const userCredential = ACCOUNT_PROVIDERS.filter(
      (provider) => PROVIDER_CONNECT_REQUIREMENT[provider].kind === 'user-credential',
    );
    const userInstance = ACCOUNT_PROVIDERS.filter(
      (provider) => PROVIDER_CONNECT_REQUIREMENT[provider].kind === 'user-instance',
    );
    expect([...OAUTH_CONNECT_PROVIDERS]).toEqual(serverOAuth);
    expect([...DIRECT_CONNECT_PROVIDERS]).toEqual(userCredential);
    expect([...WEB_ONLY_CONNECT_PROVIDERS]).toEqual(userInstance);
    expect(serverOAuth.length + userCredential.length + userInstance.length).toBe(ACCOUNT_PROVIDERS.length);
  });

  it('gates exactly the server-oauth providers in the configured map', () => {
    const hosted = oauthProviderConfig(false);
    const selfHosted = oauthProviderConfig(true);
    expect(Object.keys(hosted.providers).sort()).toEqual([...OAUTH_CONNECT_PROVIDERS].sort());
    expect(Object.keys(selfHosted.providers).sort()).toEqual([...OAUTH_CONNECT_PROVIDERS].sort());
    for (const provider of DIRECT_CONNECT_PROVIDERS) {
      expect(hosted.providers).not.toHaveProperty(provider);
    }
    for (const provider of WEB_ONLY_CONNECT_PROVIDERS) {
      expect(hosted.providers).not.toHaveProperty(provider);
    }
  });

  it('classifies the known providers by who supplies the credential', () => {
    expect(PROVIDER_CONNECT_REQUIREMENT.blogger.kind).toBe('server-oauth');
    expect(PROVIDER_CONNECT_REQUIREMENT.pinterest.kind).toBe('server-oauth');
    expect(PROVIDER_CONNECT_REQUIREMENT.bluesky).toMatchObject({ kind: 'user-credential', credentialField: 'appPassword' });
    expect(PROVIDER_CONNECT_REQUIREMENT.devto).toMatchObject({ kind: 'user-credential', credentialField: 'apiKey' });
    expect(PROVIDER_CONNECT_REQUIREMENT.mastodon.kind).toBe('user-instance');
  });
});
