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
  type MastodonDeps,
  type MastodonErrorCode,
  type MastodonInstanceInfo,
  type MastodonProfile,
} from '@/lib/mastodon-core';

export {
  fetchMastodonInstance,
  inspectMastodonInstance,
  mastodonAccountMetadata,
  mastodonAccountProviderId,
  mastodonIdempotencyKey,
  mastodonInstanceFromMetadata,
  validateMastodonMedia,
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
} from '@/lib/mastodon-media';
