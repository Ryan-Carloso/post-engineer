export const wordpressStrings = {
  accounts: {
    wordpressLabel: 'WordPress',
    wordpressDescription: 'Publish posts with images or videos to self-hosted WordPress sites.',
    wordpressConnectTitle: 'Connect WordPress',
    wordpressConnectHint:
      'Enter your WordPress site URL, username and an Application Password. Create one under Users → Profile → Application Passwords; it only authorizes the REST API and can be revoked anytime.',
    wordpressSiteUrlLabel: 'Site URL (e.g. https://example.com or https://example.com/blog)',
    wordpressUsernameLabel: 'WordPress username',
    wordpressApplicationPasswordLabel: 'Application Password',
    wordpressConnect: 'Connect WordPress',
    wordpressSecurityHint:
      'The Application Password is stored encrypted and never shown again. WordPress requires HTTPS. Use an Author, Editor or Administrator account that can upload media and publish posts.',
    wordpressConnectError: 'Could not connect WordPress. Check the site URL, username and Application Password.',
    wordpressInvalidUrlError: 'Enter a valid WordPress site URL (for example https://example.com or https://example.com/blog).',
    wordpressRequiresHttpsError: 'WordPress requires HTTPS. Use an https:// site URL: Application Passwords are never sent over HTTP.',
    wordpressSiteUnreachableError: 'Could not reach the WordPress REST API at this site. Check the site URL and try again.',
    wordpressRestDisabledError:
      'The WordPress REST API was not found at this site. Check the site URL and that the REST API is enabled and not blocked by a plugin or security rule.',
    wordpressCredentialRejectedError:
      'WordPress rejected the username or Application Password. Check the credentials and remove spaces from the Application Password.',
    wordpressPermissionDeniedError:
      'This WordPress user does not have permission to publish posts and upload media. Use an Author, Editor or Administrator account.',
    wordpressUnsafeHostError: 'That WordPress site address points to a private or unsafe network address and cannot be contacted.',
    wordpressInvalidRestLinkError: 'The site advertised an invalid WordPress REST API link. Check the site URL and try again.',
    wordpressCrossOriginRedirectError:
      'The WordPress site redirected to another domain. Credentials are never forwarded to a different site; check the site URL.',
    wordpressPortBlockedError: 'WordPress sites must use the standard HTTPS port (443).',
    wordpressRequiresApplicationPassword:
      'WordPress connects with a site URL, username and Application Password, not an OAuth sign-in. Open the accounts page to connect it.',
  },
};
