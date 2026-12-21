export const SOCIAL_PROVIDERS = [
  'youtube',
  'instagram',
  'bluesky',
  'linkedin',
  'threads',
  'facebook',
  'pinterest',
  '3speak',
  'rumble',
  'fanvue',
  'telegram',
  'wordpress',
  'mastodon',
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
  'rumble',
  'fanvue',
  'telegram',
  'wordpress',
  'kick',
  'mastodon',
] as const;
export type AccountProvider = (typeof ACCOUNT_PROVIDERS)[number];

export function isAccountProvider(value: unknown): value is AccountProvider {
  return typeof value === 'string' && (ACCOUNT_PROVIDERS as readonly string[]).includes(value);
}

export const META_PROVIDERS = ['instagram', 'threads', 'facebook'] as const satisfies readonly SocialProvider[];

export const NATIVE_PROVIDERS = ['youtube', 'facebook', 'fanvue'] as const satisfies readonly SocialProvider[];

export const LIVE_PROVIDERS = ['youtube', 'facebook', 'rumble', 'kick'] as const satisfies readonly AccountProvider[];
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

export const DIRECT_CONNECT_PROVIDERS = ['bluesky', '3speak', 'rumble', 'telegram', 'wordpress'] as const satisfies readonly SocialProvider[];
export type DirectConnectProvider = (typeof DIRECT_CONNECT_PROVIDERS)[number];

export const WEB_ONLY_CONNECT_PROVIDERS = ['mastodon'] as const satisfies readonly AccountProvider[];
export type WebOnlyConnectProvider = (typeof WEB_ONLY_CONNECT_PROVIDERS)[number];

export function isWebOnlyConnectProvider(value: unknown): value is WebOnlyConnectProvider {
  return typeof value === 'string' && (WEB_ONLY_CONNECT_PROVIDERS as readonly string[]).includes(value);
}

export type OAuthConnectProvider = Exclude<AccountProvider, DirectConnectProvider | WebOnlyConnectProvider>;
export const OAUTH_CONNECT_PROVIDERS: readonly OAuthConnectProvider[] = ACCOUNT_PROVIDERS.filter(
  (provider): provider is OAuthConnectProvider =>
    !(DIRECT_CONNECT_PROVIDERS as readonly string[]).includes(provider) &&
    !(WEB_ONLY_CONNECT_PROVIDERS as readonly string[]).includes(provider),
);

export const QUICK_CONNECT_PROVIDERS: readonly SocialProvider[] = ['youtube', 'pinterest', 'linkedin'];

export function isOAuthConnectProvider(value: unknown): value is OAuthConnectProvider {
  return typeof value === 'string' && (OAUTH_CONNECT_PROVIDERS as readonly string[]).includes(value);
}

export const IMAGE_PROVIDERS = ['instagram', 'bluesky', 'linkedin', 'threads', 'facebook', 'pinterest', 'telegram', 'wordpress', 'mastodon'] as const satisfies readonly SocialProvider[];
type ImageProvider = (typeof IMAGE_PROVIDERS)[number];

export function isImageProvider(value: unknown): value is ImageProvider {
  return typeof value === 'string' && (IMAGE_PROVIDERS as readonly string[]).includes(value);
}

export const TITLE_PROVIDERS = ['youtube', 'rumble', 'fanvue', 'wordpress'] as const satisfies readonly SocialProvider[];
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

export const FIRST_COMMENT_PROVIDERS = ['youtube', 'instagram', 'bluesky', 'linkedin', 'threads'] as const;

export function postsFirstComment(provider: string): boolean {
  return (FIRST_COMMENT_PROVIDERS as readonly string[]).includes(provider);
}

export function isCommentProvider(value: unknown): value is CommentProvider {
  return typeof value === 'string' && (COMMENT_PROVIDERS as readonly string[]).includes(value);
}

export const EMBED_PROVIDERS = ['youtube', 'instagram', 'facebook', 'threads', 'telegram', 'rumble', '3speak', 'pinterest', 'linkedin'] as const satisfies readonly SocialProvider[];
export type EmbedProvider = (typeof EMBED_PROVIDERS)[number];

export const PUBLISH_ACCOUNT_FIELDS: Record<SocialProvider, string> = {
  youtube: 'accountIds',
  instagram: 'igAccountIds',
  bluesky: 'did',
  linkedin: 'linkedinAccountIds',
  threads: 'threadsAccountIds',
  facebook: 'facebookAccountIds',
  pinterest: 'pinterestAccountIds',
  '3speak': 'threespeakAccountIds',
  rumble: 'rumbleAccountIds',
  fanvue: 'fanvueAccountIds',
  telegram: 'telegramAccountIds',
  wordpress: 'wordpressAccountIds',
  mastodon: 'mastodonAccountIds',
};

export const SCHEDULE_ACCOUNT_COLUMNS = {
  youtube: 'youtube_account_ids',
  instagram: 'instagram_account_ids',
  bluesky: 'bluesky_account_ids',
  linkedin: 'linkedin_account_ids',
  threads: 'threads_account_ids',
  facebook: 'facebook_account_ids',
  pinterest: 'pinterest_account_ids',
  '3speak': 'threespeak_account_ids',
  rumble: 'rumble_account_ids',
  fanvue: 'fanvue_account_ids',
  telegram: 'telegram_account_ids',
  wordpress: 'wordpress_account_ids',
  mastodon: 'mastodon_account_ids',
} as const satisfies Record<SocialProvider, string>;

export const MEDIA_KINDS = ['image', 'video'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

interface ProviderMediaCapability {
  readonly image: boolean;
  readonly video: boolean;
}

const PROVIDER_MEDIA_CAPABILITIES = {
  youtube: { image: false, video: true },
  instagram: { image: true, video: true },
  bluesky: { image: true, video: true },
  linkedin: { image: true, video: true },
  threads: { image: true, video: true },
  facebook: { image: true, video: true },
  pinterest: { image: true, video: true },
  '3speak': { image: false, video: true },
  rumble: { image: false, video: true },
  fanvue: { image: false, video: true },
  telegram: { image: true, video: true },
  wordpress: { image: true, video: true },
  mastodon: { image: true, video: true },
} as const satisfies Record<SocialProvider, ProviderMediaCapability>;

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
