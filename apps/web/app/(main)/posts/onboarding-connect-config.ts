import { ERROR_CODES } from '@/lib/error-codes';
import type { TranslationKey } from '@/lib/i18n';
import type { WebOnlyConnectProvider } from '@/lib/contracts/providers';
import type { OAuthProvider, SocialProvider } from '@/lib/providers/registry';

export const PROVIDER_DESCRIPTIONS: Record<SocialProvider, TranslationKey> = {
  youtube: 'accounts.youtubeDescription',
  instagram: 'accounts.instagramDescription',
  bluesky: 'accounts.blueskyDescription',
  linkedin: 'accounts.linkedinDescription',
  threads: 'accounts.threadsDescription',
  facebook: 'accounts.facebookDescription',
  pinterest: 'accounts.pinterestDescription',
  '3speak': 'accounts.threespeakDescription',
  rumble: 'accounts.rumbleDescription',
  fanvue: 'accounts.fanvueDescription',
  telegram: 'accounts.telegramDescription',
  tumblr: 'accounts.tumblrDescription',
  ghost: 'accounts.ghostDescription',
  wordpress: 'accounts.wordpressDescription',
  blogger: 'accounts.bloggerDescription',
  mastodon: 'accounts.mastodonDescription',
  devto: 'accounts.devtoDescription',
  hashnode: 'accounts.hashnodeDescription',
};

export const ONBOARDING_OAUTH_CONFIG: Record<
  OAuthProvider,
  { provider: OAuthProvider; startUrl: string; popupTitle: string; successType: string; errorType: string; queryKey: readonly string[] }
> = {
  youtube: {
    provider: 'youtube',
    startUrl: '/api/google-oauth/start',
    popupTitle: 'YouTube OAuth',
    successType: 'youtube-oauth-success',
    errorType: 'youtube-oauth-error',
    queryKey: ['social-accounts'],
  },
  instagram: {
    provider: 'instagram',
    startUrl: '/api/instagram-auth/start',
    popupTitle: 'Instagram OAuth',
    successType: 'instagram-oauth-success',
    errorType: 'instagram-oauth-error',
    queryKey: ['social-accounts'],
  },
  linkedin: {
    provider: 'linkedin',
    startUrl: '/api/linkedin-auth/start',
    popupTitle: 'LinkedIn OAuth',
    successType: 'linkedin-oauth-success',
    errorType: 'linkedin-oauth-error',
    queryKey: ['social-accounts'],
  },
  threads: {
    provider: 'threads',
    startUrl: '/api/threads-auth/start',
    popupTitle: 'Threads OAuth',
    successType: 'threads-oauth-success',
    errorType: 'threads-oauth-error',
    queryKey: ['social-accounts'],
  },
  facebook: {
    provider: 'facebook',
    startUrl: '/api/facebook-auth/start',
    popupTitle: 'Facebook OAuth',
    successType: 'facebook-oauth-success',
    errorType: 'facebook-oauth-error',
    queryKey: ['social-accounts'],
  },
  pinterest: {
    provider: 'pinterest',
    startUrl: '/api/pinterest-auth/start',
    popupTitle: 'Pinterest OAuth',
    successType: 'pinterest-oauth-success',
    errorType: 'pinterest-oauth-error',
    queryKey: ['social-accounts'],
  },
  kick: {
    provider: 'kick',
    startUrl: '/api/kick-auth/start',
    popupTitle: 'Kick OAuth',
    successType: 'kick-oauth-success',
    errorType: 'kick-oauth-error',
    queryKey: ['social-accounts'],
  },
  tumblr: {
    provider: 'tumblr',
    startUrl: '/api/tumblr-connect/start',
    popupTitle: 'Tumblr OAuth',
    successType: 'tumblr-oauth-success',
    errorType: 'tumblr-oauth-error',
    queryKey: ['social-accounts'],
  },
  blogger: {
    provider: 'blogger',
    startUrl: '/api/blogger-connect/start',
    popupTitle: 'Blogger OAuth',
    successType: 'blogger-oauth-success',
    errorType: 'blogger-oauth-error',
    queryKey: ['social-accounts'],
  },
  fanvue: {
    provider: 'fanvue',
    startUrl: '/api/fanvue-auth/start',
    popupTitle: 'Fanvue OAuth',
    successType: 'fanvue-oauth-success',
    errorType: 'fanvue-oauth-error',
    queryKey: ['social-accounts'],
  },
};

export type CredentialProvider = Exclude<SocialProvider, OAuthProvider | WebOnlyConnectProvider>;

interface CredentialConnectConfig {
  endpoint: string;
  handleField?: string;
  passwordField: string;
  titleKey: TranslationKey;
  hintKey: TranslationKey;
  handleLabelKey?: TranslationKey;
  passwordLabelKey: TranslationKey;
  submitLabelKey: TranslationKey;
  securityHintKey: TranslationKey;
  errorKey: TranslationKey;
  credentialRejectedKey?: TranslationKey;
  credentialRejectedCode?: string;
}

export const CREDENTIAL_CONFIG: Record<CredentialProvider, CredentialConnectConfig> = {
  bluesky: {
    endpoint: '/api/bluesky-connect',
    handleField: 'handle',
    passwordField: 'appPassword',
    titleKey: 'accounts.blueskyConnectTitle',
    hintKey: 'accounts.blueskyConnectHint',
    handleLabelKey: 'accounts.blueskyHandleLabel',
    passwordLabelKey: 'accounts.blueskyPasswordLabel',
    submitLabelKey: 'accounts.blueskyConnect',
    securityHintKey: 'accounts.blueskySecurityHint',
    errorKey: 'accounts.blueskyConnectError',
  },
  '3speak': {
    endpoint: '/api/threespeak-connect',
    handleField: 'username',
    passwordField: 'postingKey',
    titleKey: 'accounts.threespeakConnectTitle',
    hintKey: 'accounts.threespeakConnectHint',
    handleLabelKey: 'accounts.threespeakHandleLabel',
    passwordLabelKey: 'accounts.threespeakPasswordLabel',
    submitLabelKey: 'accounts.threespeakConnect',
    securityHintKey: 'accounts.threespeakSecurityHint',
    errorKey: 'accounts.threespeakConnectError',
    credentialRejectedKey: 'accounts.threespeakCredentialRejected',
    credentialRejectedCode: ERROR_CODES.THREESPEAK_CREDENTIAL_REJECTED,
  },
  rumble: {
    endpoint: '/api/rumble-connect',
    handleField: 'channelId',
    passwordField: 'accessToken',
    titleKey: 'accounts.rumbleConnectTitle',
    hintKey: 'accounts.rumbleConnectHint',
    handleLabelKey: 'accounts.rumbleChannelLabel',
    passwordLabelKey: 'accounts.rumbleTokenLabel',
    submitLabelKey: 'accounts.rumbleConnect',
    securityHintKey: 'accounts.rumbleSecurityHint',
    errorKey: 'accounts.rumbleConnectError',
  },
  telegram: {
    endpoint: '/api/telegram-connect',
    handleField: 'chatId',
    passwordField: 'botToken',
    titleKey: 'accounts.telegramConnectTitle',
    hintKey: 'accounts.telegramConnectHint',
    handleLabelKey: 'accounts.telegramChatLabel',
    passwordLabelKey: 'accounts.telegramTokenLabel',
    submitLabelKey: 'accounts.telegramConnect',
    securityHintKey: 'accounts.telegramSecurityHint',
    errorKey: 'accounts.telegramConnectError',
  },
  ghost: {
    endpoint: '/api/ghost-connect',
    handleField: 'adminApiUrl',
    passwordField: 'adminApiKey',
    titleKey: 'accounts.ghostConnectTitle',
    hintKey: 'accounts.ghostConnectHint',
    handleLabelKey: 'accounts.ghostAdminUrlLabel',
    passwordLabelKey: 'accounts.ghostAdminKeyLabel',
    submitLabelKey: 'accounts.ghostConnect',
    securityHintKey: 'accounts.ghostSecurityHint',
    errorKey: 'accounts.ghostConnectError',
  },
  wordpress: {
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
  },
  devto: {
    endpoint: '/api/devto-connect',
    passwordField: 'apiKey',
    titleKey: 'accounts.devtoConnectTitle',
    hintKey: 'accounts.devtoConnectHint',
    passwordLabelKey: 'accounts.devtoApiKeyLabel',
    submitLabelKey: 'accounts.devtoConnect',
    securityHintKey: 'accounts.devtoSecurityHint',
    errorKey: 'accounts.devtoConnectError',
    credentialRejectedKey: 'accounts.devtoCredentialRejected',
    credentialRejectedCode: ERROR_CODES.DEVTO_CREDENTIAL_REJECTED,
  },
  hashnode: {
    endpoint: '/api/hashnode-connect',
    handleField: 'publication',
    passwordField: 'pat',
    titleKey: 'accounts.hashnodeConnectTitle',
    hintKey: 'accounts.hashnodeConnectHint',
    handleLabelKey: 'accounts.hashnodePublicationLabel',
    passwordLabelKey: 'accounts.hashnodeTokenLabel',
    submitLabelKey: 'accounts.hashnodeConnect',
    securityHintKey: 'accounts.hashnodeSecurityHint',
    errorKey: 'accounts.hashnodeConnectError',
  },
};
