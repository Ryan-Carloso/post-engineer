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
});
