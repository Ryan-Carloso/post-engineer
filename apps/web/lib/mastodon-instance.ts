import 'server-only';

import { createHash } from 'node:crypto';

import { MAX_IMAGE_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';
import {
  defaultMastodonLimits,
  mastodonMediaKind,
  mastodonMediaProblem,
  parseSupportedMimeTypes,
  type MastodonLimits,
} from '@/lib/mastodon-text';
import {
  INSTANCE_TIMEOUT_MS,
  MAX_JSON_BYTES,
  MastodonError,
  finiteNumberField,
  isRecord,
  nonNegativeInt,
  normalizeMastodonHost,
  parseJsonBody,
  pinnedRequest,
  positiveInt,
  rejectHtmlSuccess,
  responseError,
  stringField,
  type MastodonAccountMetadata,
  type MastodonDeps,
  type MastodonInstanceInfo,
  type MastodonProfile,
} from '@/lib/mastodon-core';

function parseInstanceLimits(configuration: Record<string, unknown>): MastodonLimits {
  const defaults = defaultMastodonLimits();
  const statuses = isRecord(configuration.statuses) ? configuration.statuses : {};
  const media = isRecord(configuration.media_attachments) ? configuration.media_attachments : {};
  return {
    maxCharacters: positiveInt(finiteNumberField(statuses, 'max_characters'), defaults.maxCharacters),
    charactersReservedPerUrl: nonNegativeInt(
      finiteNumberField(statuses, 'characters_reserved_per_url'),
      defaults.charactersReservedPerUrl,
    ),
    maxMediaAttachments: nonNegativeInt(
      finiteNumberField(statuses, 'max_media_attachments') ??
        finiteNumberField(media, 'max_media_attachments'),
      defaults.maxMediaAttachments,
    ),
    imageSizeLimit: nonNegativeInt(finiteNumberField(media, 'image_size_limit'), defaults.imageSizeLimit),
    videoSizeLimit: nonNegativeInt(finiteNumberField(media, 'video_size_limit'), defaults.videoSizeLimit),
    descriptionLimit: nonNegativeInt(finiteNumberField(media, 'description_limit'), defaults.descriptionLimit),
    supportedMimeTypes: parseSupportedMimeTypes(media.supported_mime_types),
  };
}

function parseInstanceDocument(host: string, body: unknown): MastodonInstanceInfo {
  if (!isRecord(body)) {
    throw new MastodonError(
      'not_mastodon',
      'This URL did not return a Mastodon instance document. Check that it is your Mastodon server address.',
      400,
    );
  }
  const domain = stringField(body, 'domain');
  const version = stringField(body, 'version');
  const configuration = isRecord(body.configuration) ? body.configuration : null;
  if (domain === null || version === null || configuration === null) {
    throw new MastodonError(
      'not_mastodon',
      'This URL did not return a Mastodon instance document. Check that it is your Mastodon server address.',
      400,
    );
  }
  const title = stringField(body, 'title');
  return {
    host,
    title: title === null ? domain : title,
    version,
    limits: parseInstanceLimits(configuration),
  };
}

export async function fetchMastodonInstance(
  host: string,
  deps?: MastodonDeps,
): Promise<MastodonInstanceInfo> {
  const response = await pinnedRequest(
    host,
    '/api/v2/instance',
    {
      headers: { Accept: 'application/json' },
      timeoutMs: INSTANCE_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
    },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) {
    const error = responseError('/api/v2/instance', response, bodyText);
    if (error.code === 'content_rejected') {
      throw new MastodonError(
        'not_mastodon',
        'This URL did not return a Mastodon instance document. Check that it is your Mastodon server address.',
        400,
      );
    }
    throw error;
  }
  rejectHtmlSuccess('/api/v2/instance', response, bodyText);
  const body = parseJsonBody(response, bodyText);
  return parseInstanceDocument(host, body);
}

export async function inspectMastodonInstance(
  rawHost: string,
  deps?: MastodonDeps,
): Promise<MastodonInstanceInfo> {
  const host = normalizeMastodonHost(rawHost);
  return fetchMastodonInstance(host, deps);
}

export function mastodonInstanceFromMetadata(metadata: Record<string, unknown>): string | null {
  return stringField(metadata, 'instance');
}

export function mastodonAccountMetadata(
  instance: MastodonInstanceInfo,
  profile: MastodonProfile,
): MastodonAccountMetadata {
  return {
    instance: instance.host,
    acct: profile.acct,
    display_name: profile.displayName,
    avatar: profile.avatar,
    max_characters: instance.limits.maxCharacters,
    characters_reserved_per_url: instance.limits.charactersReservedPerUrl,
    max_media_attachments: instance.limits.maxMediaAttachments,
    image_size_limit: instance.limits.imageSizeLimit,
    video_size_limit: instance.limits.videoSizeLimit,
    description_limit: instance.limits.descriptionLimit,
    supported_mime_types: instance.limits.supportedMimeTypes,
  };
}

export interface MastodonMediaValidation {
  kind: 'image' | 'video';
  productCapBytes: number;
  effectiveLimitBytes: number;
}

export function validateMastodonMedia(
  contentType: string,
  sizeBytes: number,
  limits: MastodonLimits,
): MastodonMediaValidation {
  const problem = mastodonMediaProblem(contentType, sizeBytes, limits);
  if (problem !== null) {
    throw new MastodonError('media_not_allowed', problem, 422);
  }
  const kind = mastodonMediaKind(contentType);
  if (kind === null) {
    throw new MastodonError('media_not_allowed', 'Mastodon accepts a JPEG or PNG image or an MP4 or MOV video.', 422);
  }
  const productCap = kind === 'image' ? MAX_IMAGE_UPLOAD_BYTES : MAX_VIDEO_UPLOAD_BYTES;
  const instanceCap = kind === 'image' ? limits.imageSizeLimit : limits.videoSizeLimit;
  return { kind, productCapBytes: productCap, effectiveLimitBytes: Math.min(productCap, instanceCap) };
}

export function mastodonAccountProviderId(host: string, accountId: string): string {
  return `${host}:${accountId}`;
}

export function mastodonIdempotencyKey(slotId: string, accountId: string): string {
  return createHash('sha256').update(`mastodon\u0000${slotId}\u0000${accountId}`, 'utf8').digest('hex');
}
