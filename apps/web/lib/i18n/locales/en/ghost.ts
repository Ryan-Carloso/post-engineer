export const ghostStrings = {
  accounts: {
    ghostLabel: 'Ghost',
    ghostDescription: 'Publish blog posts with a featured image to your Ghost site (Ghost(Pro) or self-hosted).',
    ghostConnectTitle: 'Connect Ghost',
    ghostConnectHint:
      'Ghost has no OAuth: create a Custom integration in Ghost Settings → Integrations and paste its Admin API URL and Admin API key. The key is stored encrypted and never shown again.',
    ghostAdminUrlLabel: 'Ghost Admin URL (for example https://blog.example.com/ghost)',
    ghostAdminKeyLabel: 'Admin API key (id:secret from the Custom integration)',
    ghostConnect: 'Connect Ghost',
    ghostSetupTitle: 'How to set it up',
    ghostSetupIntegration: 'In Ghost Admin, open Settings → Integrations → Add custom integration and give it a name.',
    ghostSetupKey: 'Copy the Admin API key (format id:secret: 24 hex characters, a colon, then 64 hex characters).',
    ghostSetupUrl: 'Use your site Admin URL. For example https://blog.example.com/ghost, or https://example.com/blog/ghost when Ghost runs in a subdirectory. Ghost(Pro) sites use https://yoursite.ghost.io/ghost.',
    ghostSecurityHint:
      'Anyone with the Admin API key can manage your Ghost posts. Keep it private — if it leaks, regenerate the key in Settings → Integrations and reconnect.',
    ghostConnectError: 'Could not connect Ghost. Check the Admin URL and the Admin API key, then try again.',
    ghostErrorInvalidUrl: 'Enter a valid HTTPS Ghost Admin URL (for example https://blog.example.com/ghost).',
    ghostErrorInvalidKey: 'Ghost Admin API key must be id:secret (24 hex characters, a colon, then 64 hex characters).',
    ghostErrorCredentialRejected: 'Ghost rejected the Admin API key. Generate a new key in Settings → Integrations and try again.',
    ghostErrorForbidden: 'This Ghost integration does not have permission to manage posts.',
    ghostErrorSiteNotFound: 'The Ghost Admin API was not found at that URL. Check the address and include /ghost for subdirectory installs.',
    ghostErrorInvalidResponse: 'That URL answered with a web page instead of the Ghost Admin API. Use the Admin API URL with /ghost.',
    ghostErrorUrlNotAllowed: 'That Ghost site address is not a public HTTPS address.',
    ghostErrorUnavailable: 'Could not reach Ghost right now. Check the URL and try again.',
  },
};
