import { MAX_IMAGE_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';

export const MASTODON_SCOPES = 'read:accounts write:statuses write:media';
export const MASTODON_DEFAULT_MAX_CHARACTERS = 500;
export const MASTODON_DEFAULT_URL_RESERVED = 23;
const MASTODON_DEFAULT_MAX_MEDIA_ATTACHMENTS = 4;
const MASTODON_DEFAULT_DESCRIPTION_LIMIT = 1500;
const MASTODON_DEFAULT_SUPPORTED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'video/mp4',
  'video/quicktime',
] as const;

const URL_PATTERN = /https?:\/\/[^\s]+/gu;

export interface MastodonLimits {
  maxCharacters: number;
  charactersReservedPerUrl: number;
  maxMediaAttachments: number;
  imageSizeLimit: number;
  videoSizeLimit: number;
  descriptionLimit: number;
  supportedMimeTypes: string[];
}

export type MastodonTextLimits = Pick<MastodonLimits, 'maxCharacters' | 'charactersReservedPerUrl'>;

function positiveInt(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const rounded = Math.trunc(value);
  return rounded > 0 ? rounded : fallback;
}

function nonNegativeInt(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const rounded = Math.trunc(value);
  return rounded >= 0 ? rounded : fallback;
}

export function defaultMastodonLimits(): MastodonLimits {
  return {
    maxCharacters: MASTODON_DEFAULT_MAX_CHARACTERS,
    charactersReservedPerUrl: MASTODON_DEFAULT_URL_RESERVED,
    maxMediaAttachments: MASTODON_DEFAULT_MAX_MEDIA_ATTACHMENTS,
    imageSizeLimit: MAX_IMAGE_UPLOAD_BYTES,
    videoSizeLimit: MAX_VIDEO_UPLOAD_BYTES,
    descriptionLimit: MASTODON_DEFAULT_DESCRIPTION_LIMIT,
    supportedMimeTypes: [...MASTODON_DEFAULT_SUPPORTED_MIME_TYPES],
  };
}

function mastodonTextLimitsFromRecord(metadata: Record<string, unknown>): MastodonTextLimits {
  return {
    maxCharacters: positiveInt(metadata.max_characters, MASTODON_DEFAULT_MAX_CHARACTERS),
    charactersReservedPerUrl: nonNegativeInt(
      metadata.characters_reserved_per_url,
      MASTODON_DEFAULT_URL_RESERVED,
    ),
  };
}

const MAX_SUPPORTED_MIME_TYPES = 64;
const MAX_MIME_TYPE_LENGTH = 100;

export function parseSupportedMimeTypes(value: unknown): string[] {
  if (!Array.isArray(value)) return [...MASTODON_DEFAULT_SUPPORTED_MIME_TYPES];
  const types = value
    .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length <= MAX_MIME_TYPE_LENGTH);
  const unique = [...new Set(types)].slice(0, MAX_SUPPORTED_MIME_TYPES);
  return unique.length > 0 ? unique : [...MASTODON_DEFAULT_SUPPORTED_MIME_TYPES];
}

export function mastodonLimitsFromMetadata(metadata: Record<string, unknown>): MastodonLimits {
  const defaults = defaultMastodonLimits();
  const text = mastodonTextLimitsFromRecord(metadata);
  return {
    maxCharacters: text.maxCharacters,
    charactersReservedPerUrl: text.charactersReservedPerUrl,
    maxMediaAttachments: nonNegativeInt(
      typeof metadata.max_media_attachments === 'number' ? metadata.max_media_attachments : null,
      defaults.maxMediaAttachments,
    ),
    imageSizeLimit: nonNegativeInt(
      typeof metadata.image_size_limit === 'number' ? metadata.image_size_limit : null,
      defaults.imageSizeLimit,
    ),
    videoSizeLimit: nonNegativeInt(
      typeof metadata.video_size_limit === 'number' ? metadata.video_size_limit : null,
      defaults.videoSizeLimit,
    ),
    descriptionLimit: nonNegativeInt(
      typeof metadata.description_limit === 'number' ? metadata.description_limit : null,
      defaults.descriptionLimit,
    ),
    supportedMimeTypes: parseSupportedMimeTypes(metadata.supported_mime_types),
  };
}

export function mastodonHandle(acct: string, instance: string): string {
  const cleanedAcct = acct.trim().replace(/^@+/, '');
  const cleanedInstance = instance.trim().replace(/^@+/, '');
  if (cleanedAcct === '') {
    return cleanedInstance === '' ? '' : `@${cleanedInstance}`;
  }
  if (cleanedAcct.includes('@')) return `@${cleanedAcct}`;
  return cleanedInstance === '' ? `@${cleanedAcct}` : `@${cleanedAcct}@${cleanedInstance}`;
}

export function mastodonEffectiveLength(text: string, charactersReservedPerUrl: number): number {
  let length = 0;
  let cursor = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const index = match.index ?? 0;
    if (index > cursor) length += Array.from(text.slice(cursor, index)).length;
    length += charactersReservedPerUrl;
    cursor = index + match[0].length;
  }
  if (cursor < text.length) length += Array.from(text.slice(cursor)).length;
  return length;
}

export function mastodonTextFits(text: string, limits: MastodonTextLimits): boolean {
  return mastodonEffectiveLength(text, limits.charactersReservedPerUrl) <= limits.maxCharacters;
}

export function mastodonMediaKind(contentType: string): 'image' | 'video' | null {
  if (contentType === 'image/jpeg' || contentType === 'image/png') return 'image';
  if (contentType === 'video/mp4' || contentType === 'video/quicktime') return 'video';
  return null;
}

export function mastodonMediaProblem(
  contentType: string,
  sizeBytes: number,
  limits: MastodonLimits,
): string | null {
  const kind = mastodonMediaKind(contentType);
  if (kind === null) {
    return 'Mastodon accepts a JPEG or PNG image or an MP4 or MOV video.';
  }
  const normalized = contentType.toLowerCase();
  const allowedTypes = limits.supportedMimeTypes.map((item) => item.toLowerCase());
  if (!allowedTypes.includes(normalized)) {
    return `This Mastodon instance does not accept ${normalized} media.`;
  }
  const productCap = kind === 'image' ? MAX_IMAGE_UPLOAD_BYTES : MAX_VIDEO_UPLOAD_BYTES;
  const instanceCap = kind === 'image' ? limits.imageSizeLimit : limits.videoSizeLimit;
  const effectiveCap = Math.min(productCap, instanceCap);
  if (sizeBytes > effectiveCap) {
    const capLabel =
      effectiveCap < 1024 * 1024
        ? `${effectiveCap} bytes`
        : `${Number((effectiveCap / (1024 * 1024)).toFixed(1))} MB`;
    const owner = instanceCap < productCap ? 'This Mastodon instance' : 'Post Engineer';
    return `${owner} accepts ${kind} files up to ${capLabel}.`;
  }
  return null;
}
