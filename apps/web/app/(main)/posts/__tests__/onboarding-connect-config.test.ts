import { describe, expect, it } from 'vitest';

import { CREDENTIAL_CONFIG, PROVIDER_DESCRIPTIONS } from '../onboarding-connect-config';

describe('onboarding connect config', () => {
  it('connects WordPress through its credential endpoint and fields', () => {
    expect(CREDENTIAL_CONFIG.wordpress).toEqual({
      endpoint: '/api/wordpress-connect',
      handleField: 'username',
      passwordField: 'applicationPassword',
      titleKey: 'accounts.wordpressConnectTitle',
      hintKey: 'accounts.wordpressConnectHint',
      handleLabelKey: 'accounts.wordpressUsernameLabel',
      passwordLabelKey: 'accounts.wordpressApplicationPasswordLabel',
      submitLabelKey: 'accounts.wordpressConnect',
      securityHintKey: 'accounts.wordpressSecurityHint',
      errorKey: 'accounts.wordpressConnectError',
    });
  });

  it('describes WordPress with its own description key', () => {
    expect(PROVIDER_DESCRIPTIONS.wordpress).toBe('accounts.wordpressDescription');
  });

  it('connects Dev.to through its API-key endpoint and fields', () => {
    expect(CREDENTIAL_CONFIG.devto).toEqual({
      endpoint: '/api/devto-connect',
      passwordField: 'apiKey',
      titleKey: 'accounts.devtoConnectTitle',
      hintKey: 'accounts.devtoConnectHint',
      passwordLabelKey: 'accounts.devtoApiKeyLabel',
      submitLabelKey: 'accounts.devtoConnect',
      securityHintKey: 'accounts.devtoSecurityHint',
      errorKey: 'accounts.devtoConnectError',
      credentialRejectedKey: 'accounts.devtoCredentialRejected',
      credentialRejectedCode: 'DEVTO_CREDENTIAL_REJECTED',
    });
  });

  it('describes Dev.to with its own description key', () => {
    expect(PROVIDER_DESCRIPTIONS.devto).toBe('accounts.devtoDescription');
  });
});
