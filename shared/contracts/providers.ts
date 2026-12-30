export const SOCIAL_PROVIDERS = [
  'youtube',
  'instagram',
  'bluesky',
  'linkedin',
  'threads',
  'facebook',
  'pinterest',
  '3speak',
  'fanvue',
  'telegram',
  'tumblr',
  'ghost',
  'wordpress',
  'blogger',
  'mastodon',
  'devto',
  'hashnode',
] as const;
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];

export const ACCOUNT_PROVIDERS = [
  'youtube',
  'instagram',
  'bluesky',
  'linkedin',
  'threads',
  'facebook',
  'pinterest',
  '3speak',
  'fanvue',
  'telegram',
  'tumblr',
  'ghost',
  'wordpress',
  'blogger',
  'mastodon',
  'devto',
  'hashnode',
  'kick',
] as const;
export type AccountProvider = (typeof ACCOUNT_PROVIDERS)[number];

export function isAccountProvider(value: unknown): value is AccountProvider {
  return typeof value === 'string' && (ACCOUNT_PROVIDERS as readonly string[]).includes(value);
}

type ProviderConnectRequirement =
  | { kind: 'server-oauth'; displayName: string; envPrefix: string }
  | { kind: 'user-credential'; displayName: string; credentialField: string }
  | { kind: 'user-instance'; displayName: string; instanceField: string };

export const PROVIDER_CONNECT_REQUIREMENT = {
  youtube: { kind: 'server-oauth', displayName: 'YouTube', envPrefix: 'GOOGLE' },
  instagram: { kind: 'server-oauth', displayName: 'Instagram', envPrefix: 'INSTAGRAM' },
  bluesky: { kind: 'user-credential', displayName: 'Bluesky', credentialField: 'appPassword' },
  linkedin: { kind: 'server-oauth', displayName: 'LinkedIn', envPrefix: 'LINKEDIN' },
  threads: { kind: 'server-oauth', displayName: 'Threads', envPrefix: 'THREADS' },
  facebook: { kind: 'server-oauth', displayName: 'Facebook', envPrefix: 'FACEBOOK' },
  pinterest: { kind: 'server-oauth', displayName: 'Pinterest', envPrefix: 'PINTEREST' },
  '3speak': { kind: 'user-credential', displayName: '3Speak', credentialField: 'postingKey' },
  fanvue: { kind: 'server-oauth', displayName: 'Fanvue', envPrefix: 'FANVUE' },
  telegram: { kind: 'user-credential', displayName: 'Telegram', credentialField: 'botToken' },
  tumblr: { kind: 'server-oauth', displayName: 'Tumblr', envPrefix: 'TUMBLR' },
  ghost: { kind: 'user-credential', displayName: 'Ghost', credentialField: 'adminApiKey' },
  wordpress: { kind: 'user-credential', displayName: 'WordPress', credentialField: 'applicationPassword' },
  blogger: { kind: 'server-oauth', displayName: 'Blogger', envPrefix: 'BLOGGER' },
  mastodon: { kind: 'user-instance', displayName: 'Mastodon', instanceField: 'instance' },
  devto: { kind: 'user-credential', displayName: 'Dev.to', credentialField: 'apiKey' },
  hashnode: { kind: 'user-credential', displayName: 'Hashnode', credentialField: 'pat' },
  kick: { kind: 'server-oauth', displayName: 'Kick', envPrefix: 'KICK' },
} as const satisfies Record<AccountProvider, ProviderConnectRequirement>;

type ProviderWithRequirementKind<Kind extends ProviderConnectRequirement['kind']> = {
  [Provider in AccountProvider]: (typeof PROVIDER_CONNECT_REQUIREMENT)[Provider]['kind'] extends Kind ? Provider : never;
}[AccountProvider];

export const META_PROVIDERS = ['instagram', 'threads', 'facebook'] as const satisfies readonly SocialProvider[];

type ProviderTokenRenewal = 'refresh-token' | 'session-refresh' | 'stored-credential';
export const PROVIDER_TOKEN_RENEWAL = {
  youtube: 'refresh-token',
  instagram: 'refresh-token',
  bluesky: 'session-refresh',
  linkedin: 'refresh-token',
  threads: 'refresh-token',
  facebook: 'refresh-token',
  pinterest: 'refresh-token',
  '3speak': 'stored-credential',
  fanvue: 'refresh-token',
  telegram: 'stored-credential',
  tumblr: 'refresh-token',
  ghost: 'stored-credential',
  wordpress: 'stored-credential',
  blogger: 'refresh-token',
  mastodon: 'stored-credential',
  devto: 'stored-credential',
  hashnode: 'stored-credential',
  kick: 'refresh-token',
} as const satisfies Record<AccountProvider, ProviderTokenRenewal>;

type ProviderDailyMetrics = 'counters' | 'no-counters';
export const PROVIDER_DAILY_METRICS = {
  youtube: 'counters',
  instagram: 'counters',
  bluesky: 'counters',
  linkedin: 'counters',
  threads: 'counters',
  facebook: 'counters',
  pinterest: 'counters',
  '3speak': 'counters',
  fanvue: 'no-counters',
  telegram: 'no-counters',
  tumblr: 'counters',
  ghost: 'no-counters',
  wordpress: 'no-counters',
  blogger: 'counters',
  mastodon: 'counters',
  devto: 'counters',
  hashnode: 'no-counters',
} as const satisfies Record<SocialProvider, ProviderDailyMetrics>;

export const DAILY_METRICS_COUNTER_PROVIDERS: readonly SocialProvider[] = SOCIAL_PROVIDERS.filter(
  (provider) => PROVIDER_DAILY_METRICS[provider] === 'counters',
);

type ProviderPostViews = 'reported' | 'not-reported';
export const PROVIDER_POST_VIEWS = {
  youtube: 'reported',
  instagram: 'reported',
  bluesky: 'not-reported',
  linkedin: 'not-reported',
  threads: 'reported',
  facebook: 'reported',
  pinterest: 'reported',
  '3speak': 'reported',
  fanvue: 'not-reported',
  telegram: 'not-reported',
  tumblr: 'not-reported',
  ghost: 'not-reported',
  wordpress: 'not-reported',
  blogger: 'not-reported',
  mastodon: 'not-reported',
  devto: 'reported',
  hashnode: 'not-reported',
} as const satisfies Record<SocialProvider, ProviderPostViews>;

export const TOKEN_REFRESH_PENDING_PROVIDERS = ['linkedin'] as const satisfies readonly SocialProvider[];
const TOKEN_REFRESH_ON_USE_PROVIDERS = ['kick'] as const satisfies readonly AccountProvider[];
type RefreshTokenProvider = {
  [Provider in SocialProvider]: (typeof PROVIDER_TOKEN_RENEWAL)[Provider] extends 'refresh-token' ? Provider : never;
}[SocialProvider];
export type TokenRefreshProvider = Exclude<RefreshTokenProvider, (typeof TOKEN_REFRESH_PENDING_PROVIDERS)[number]>;
export const TOKEN_REFRESH_PROVIDERS: readonly TokenRefreshProvider[] = SOCIAL_PROVIDERS.filter(
  (provider): provider is TokenRefreshProvider =>
    PROVIDER_TOKEN_RENEWAL[provider] === 'refresh-token' &&
    !(TOKEN_REFRESH_PENDING_PROVIDERS as readonly string[]).includes(provider) &&
    !(TOKEN_REFRESH_ON_USE_PROVIDERS as readonly string[]).includes(provider),
);

export const NATIVE_PROVIDERS = ['youtube', 'facebook', 'fanvue'] as const satisfies readonly SocialProvider[];

export const LIVE_PROVIDERS = ['youtube', 'facebook', 'kick'] as const satisfies readonly AccountProvider[];
export type LiveProvider = (typeof LIVE_PROVIDERS)[number];
export type NativeProvider = (typeof NATIVE_PROVIDERS)[number];

export function isNativeProvider(value: unknown): value is NativeProvider {
  return typeof value === 'string' && (NATIVE_PROVIDERS as readonly string[]).includes(value);
}

export const PUBLIC_PROVIDERS: readonly SocialProvider[] = SOCIAL_PROVIDERS.filter(
  (provider) => !(META_PROVIDERS as readonly string[]).includes(provider),
);

export function isSocialProvider(value: unknown): value is SocialProvider {
  return typeof value === 'string' && (SOCIAL_PROVIDERS as readonly string[]).includes(value);
}

export type DirectConnectProvider = ProviderWithRequirementKind<'user-credential'>;
export const DIRECT_CONNECT_PROVIDERS: readonly DirectConnectProvider[] = ACCOUNT_PROVIDERS.filter(
  (provider): provider is DirectConnectProvider => PROVIDER_CONNECT_REQUIREMENT[provider].kind === 'user-credential',
);

export type WebOnlyConnectProvider = ProviderWithRequirementKind<'user-instance'>;
export const WEB_ONLY_CONNECT_PROVIDERS: readonly WebOnlyConnectProvider[] = ACCOUNT_PROVIDERS.filter(
  (provider): provider is WebOnlyConnectProvider => PROVIDER_CONNECT_REQUIREMENT[provider].kind === 'user-instance',
);

export function isWebOnlyConnectProvider(value: unknown): value is WebOnlyConnectProvider {
  return typeof value === 'string' && (WEB_ONLY_CONNECT_PROVIDERS as readonly string[]).includes(value);
}

export type OAuthConnectProvider = ProviderWithRequirementKind<'server-oauth'>;
export const OAUTH_CONNECT_PROVIDERS: readonly OAuthConnectProvider[] = ACCOUNT_PROVIDERS.filter(
  (provider): provider is OAuthConnectProvider => PROVIDER_CONNECT_REQUIREMENT[provider].kind === 'server-oauth',
);

export function serverOAuthEnvPrefix(provider: OAuthConnectProvider): string {
  const requirement = PROVIDER_CONNECT_REQUIREMENT[provider];
  if (requirement.kind !== 'server-oauth') throw new Error(`Provider ${provider} does not use server OAuth credentials.`);
  return requirement.envPrefix;
}

export function isOAuthConnectProvider(value: unknown): value is OAuthConnectProvider {
  return typeof value === 'string' && (OAUTH_CONNECT_PROVIDERS as readonly string[]).includes(value);
}

export type ProviderMediaKind = 'image' | 'video' | 'text';

interface ProviderMediaCapability {
  image: boolean;
  video: boolean;
  text: boolean;
  maxItems: number;
}
export const PROVIDER_MEDIA_CAPABILITIES = {
  youtube: { image: false, video: true, text: false, maxItems: 1 },
  instagram: { image: true, video: true, text: false, maxItems: 10 },
  bluesky: { image: true, video: true, text: false, maxItems: 4 },
  linkedin: { image: true, video: true, text: false, maxItems: 9 },
  threads: { image: true, video: true, text: false, maxItems: 10 },
  facebook: { image: true, video: true, text: false, maxItems: 10 },
  pinterest: { image: true, video: true, text: false, maxItems: 1 },
  '3speak': { image: false, video: true, text: false, maxItems: 1 },
  fanvue: { image: false, video: true, text: false, maxItems: 1 },
  telegram: { image: true, video: true, text: false, maxItems: 1 },
  tumblr: { image: true, video: true, text: false, maxItems: 10 },
  ghost: { image: true, video: false, text: false, maxItems: 1 },
  wordpress: { image: true, video: true, text: false, maxItems: 1 },
  blogger: { image: false, video: false, text: true, maxItems: 0 },
  mastodon: { image: true, video: true, text: false, maxItems: 4 },
  devto: { image: true, video: false, text: false, maxItems: 1 },
  hashnode: { image: true, video: false, text: false, maxItems: 1 },
} as const satisfies Record<SocialProvider, ProviderMediaCapability>;
type ImageProvider = {
  [Provider in SocialProvider]: (typeof PROVIDER_MEDIA_CAPABILITIES)[Provider]['image'] extends true ? Provider : never;
}[SocialProvider];
export const IMAGE_PROVIDERS = SOCIAL_PROVIDERS.filter((provider): provider is ImageProvider => PROVIDER_MEDIA_CAPABILITIES[provider].image);
export function providerAcceptsMediaKind(provider: SocialProvider, kind: ProviderMediaKind): boolean {
  return PROVIDER_MEDIA_CAPABILITIES[provider][kind];
}
const MAX_MEDIA_ITEMS_PER_POST = 10;
export function providerMaxMediaItems(provider: SocialProvider): number {
  return Math.min(PROVIDER_MEDIA_CAPABILITIES[provider].maxItems, MAX_MEDIA_ITEMS_PER_POST);
}
export function providerSupportsMultipleImages(provider: SocialProvider): boolean {
  return PROVIDER_MEDIA_CAPABILITIES[provider].image && providerMaxMediaItems(provider) > 1;
}
type TextOnlyProvider = {
  [Provider in SocialProvider]: (typeof PROVIDER_MEDIA_CAPABILITIES)[Provider]['text'] extends true ? Provider : never;
}[SocialProvider];
export const TEXT_ONLY_PROVIDERS = SOCIAL_PROVIDERS.filter((provider): provider is TextOnlyProvider => PROVIDER_MEDIA_CAPABILITIES[provider].text);
export function providerRequiresMedia(provider: SocialProvider): boolean {
  const capability = PROVIDER_MEDIA_CAPABILITIES[provider];
  return capability.image || capability.video;
}
export function isImageProvider(value: unknown): value is ImageProvider {
  return typeof value === 'string' && (IMAGE_PROVIDERS as readonly string[]).includes(value);
}

export function isTextOnlyProvider(value: unknown): value is TextOnlyProvider {
  return typeof value === 'string' && (TEXT_ONLY_PROVIDERS as readonly string[]).includes(value);
}

export const TITLE_PROVIDERS = ['youtube', 'fanvue', 'ghost', 'wordpress', 'blogger', 'devto', 'hashnode'] as const satisfies readonly SocialProvider[];
type TitleProvider = (typeof TITLE_PROVIDERS)[number];

export function isTitleProvider(value: unknown): value is TitleProvider {
  return typeof value === 'string' && (TITLE_PROVIDERS as readonly string[]).includes(value);
}

export const AI_LABEL_PROVIDERS = ['youtube', 'instagram', 'threads', 'facebook', 'pinterest'] as const satisfies readonly SocialProvider[];
type AiLabelProvider = (typeof AI_LABEL_PROVIDERS)[number];

export function isAiLabelProvider(value: unknown): value is AiLabelProvider {
  return typeof value === 'string' && (AI_LABEL_PROVIDERS as readonly string[]).includes(value);
}

export const RESUMABLE_UPLOAD_PROVIDERS = ['youtube', 'linkedin', '3speak'] as const satisfies readonly SocialProvider[];

export const COMMENT_PROVIDERS = ['youtube', 'instagram', 'bluesky', 'linkedin', 'threads', 'telegram'] as const satisfies readonly SocialProvider[];
export type CommentProvider = (typeof COMMENT_PROVIDERS)[number];

export const FIRST_COMMENT_PROVIDERS = COMMENT_PROVIDERS;

export function postsFirstComment(provider: string): boolean {
  return (FIRST_COMMENT_PROVIDERS as readonly string[]).includes(provider);
}

export function isCommentProvider(value: unknown): value is CommentProvider {
  return typeof value === 'string' && (COMMENT_PROVIDERS as readonly string[]).includes(value);
}

export const EMBED_PROVIDERS = ['youtube', 'instagram', 'facebook', 'threads', 'telegram', '3speak', 'pinterest', 'linkedin'] as const satisfies readonly SocialProvider[];
export type EmbedProvider = (typeof EMBED_PROVIDERS)[number];

export const PUBLISH_ACCOUNT_FIELDS = {
  youtube: 'accountIds',
  instagram: 'igAccountIds',
  bluesky: 'did',
  linkedin: 'linkedinAccountIds',
  threads: 'threadsAccountIds',
  facebook: 'facebookAccountIds',
  pinterest: 'pinterestAccountIds',
  '3speak': 'threespeakAccountIds',
  fanvue: 'fanvueAccountIds',
  telegram: 'telegramAccountIds',
  tumblr: 'tumblrAccountIds',
  ghost: 'ghostAccountIds',
  wordpress: 'wordpressAccountIds',
  blogger: 'bloggerAccountIds',
  mastodon: 'mastodonAccountIds',
  devto: 'devtoAccountIds',
  hashnode: 'hashnodeAccountIds',
} as const satisfies Record<SocialProvider, string>;

export const SCHEDULE_ACCOUNT_COLUMNS = {
  youtube: 'youtube_account_ids',
  instagram: 'instagram_account_ids',
  bluesky: 'bluesky_account_ids',
  linkedin: 'linkedin_account_ids',
  threads: 'threads_account_ids',
  facebook: 'facebook_account_ids',
  pinterest: 'pinterest_account_ids',
  '3speak': 'threespeak_account_ids',
  fanvue: 'fanvue_account_ids',
  telegram: 'telegram_account_ids',
  tumblr: 'tumblr_account_ids',
  ghost: 'ghost_account_ids',
  wordpress: 'wordpress_account_ids',
  blogger: 'blogger_account_ids',
  mastodon: 'mastodon_account_ids',
  devto: 'devto_account_ids',
  hashnode: 'hashnode_account_ids',
} as const satisfies Record<SocialProvider, string>;

export const NULLABLE_ACCOUNT_ID_PROVIDERS = ['tumblr', 'wordpress', 'blogger', 'mastodon', 'devto', 'hashnode'] as const satisfies readonly SocialProvider[];

export const MEDIA_KINDS = ['image', 'video'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];


export function isMediaKind(value: unknown): value is MediaKind {
  return typeof value === 'string' && (MEDIA_KINDS as readonly string[]).includes(value);
}

export function mediaKindForContentType(contentType: string): MediaKind | null {
  if (contentType.startsWith('image/')) return 'image';
  if (contentType.startsWith('video/')) return 'video';
  return null;
}

export function providerSupportsMedia(
  provider: SocialProvider,
  mediaKind: MediaKind,
  contentType?: string | null,
): boolean {
  const capability = PROVIDER_MEDIA_CAPABILITIES[provider];
  if (!capability[mediaKind]) return false;
  if (contentType == null || contentType === '') return true;
  return mediaKindForContentType(contentType) === mediaKind;
}

export function providerRejectsVideo(provider: string): boolean {
  return isSocialProvider(provider) && !PROVIDER_MEDIA_CAPABILITIES[provider].video;
}
