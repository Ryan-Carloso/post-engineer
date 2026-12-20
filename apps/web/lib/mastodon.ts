import 'server-only';

export {
  MASTODON_SCOPES,
  mastodonHandle,
  mastodonTextFits,
  type MastodonLimits,
} from '@/lib/mastodon-text';

export {
  MastodonError,
  abortError,
  isAbortError,
  normalizeMastodonHost,
  throwIfAborted,
  type MastodonAccountMetadata,
  type MastodonAppCredentials,
  type MastodonDeps,
  type MastodonErrorCode,
  type MastodonInstanceInfo,
  type MastodonProfile,
  type MastodonPublishedStatus,
} from '@/lib/mastodon-core';

export {
  fetchMastodonInstance,
  inspectMastodonInstance,
  mastodonAccountMetadata,
  mastodonAccountProviderId,
  mastodonIdempotencyKey,
  mastodonInstanceFromMetadata,
  validateMastodonMedia,
  type MastodonMediaValidation,
} from '@/lib/mastodon-instance';

export {
  buildMastodonAuthorizeUrl,
  exchangeMastodonCode,
  registerMastodonApp,
  verifyMastodonCredentials,
} from '@/lib/mastodon-oauth';

export {
  createMastodonStatus,
  multipartFileBody,
  uploadMastodonMedia,
  type CreateMastodonStatusInput,
  type UploadMastodonMediaInput,
} from '@/lib/mastodon-media';
