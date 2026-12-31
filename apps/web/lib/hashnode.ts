import { lookup } from 'node:dns/promises';

import { HashnodeError } from '@/lib/errors';
import { HASHNODE_IMAGE_MAX_BYTES } from '@/lib/hashnode-limits';
import { assertHashnodeContent, assertHashnodeTitle, buildHashnodeMarkdown } from '@/lib/hashnode-markdown';
import { OUTBOUND_UPLOAD_TIMEOUT_MS } from '@/lib/outbound-fetch';
import { HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION, HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION, HASHNODE_ME_QUERY, HASHNODE_PUBLICATIONS_QUERY, HASHNODE_PUBLICATION_MEMBERS_QUERY, HASHNODE_PUBLICATION_QUERY, HASHNODE_PUBLISH_POST_MUTATION, type HashnodePublishedPost, type HashnodeRequestOptions, type HashnodeUploadedImage, type UnknownRecord } from '@/lib/hashnode-queries';
import { hashNodeError, isRedirectResponse, hashnodeGraphql, recordOf, requestOptionsOf, requestOverridesOf, requireHashnodePat, requireHashnodePublicationId, retryAfterSecondsOf, scrubDetail, sendRequest, stringOf, thrownRequestError } from '@/lib/hashnode-graphql';
import { httpsUrlOf, normalizeHost } from '@/lib/hashnode-publications';
import { requestPinned } from '@/lib/ssrf/pinned-request';
import { resolvePublicHost } from '@/lib/ssrf/resolve-public-host';

const HASHNODE_UPLOAD_RESPONSE_MAX_BYTES = 1024 * 1024;

export { HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION, HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION, HASHNODE_GRAPHQL_ENDPOINT, HASHNODE_ME_QUERY, HASHNODE_PUBLICATIONS_QUERY, HASHNODE_PUBLICATION_MEMBERS_QUERY, HASHNODE_PUBLICATION_QUERY, HASHNODE_PUBLISH_POST_MUTATION, type HashnodePublication, type HashnodePublishedPost, type HashnodeUploadedImage, type HashnodeUser } from '@/lib/hashnode-queries';
export { hashnodePublicationMetadataOf, hashnodePublicationNameOf, listHashnodePublications, resolveHashnodePublication, validateHashnodePat } from '@/lib/hashnode-publications';

export function buildHashnodePublishInput(input: {
  publicationId: string;
  title: string;
  contentMarkdown: string;
  coverImageUrl?: string;
}): Record<string, unknown> {
  return {
    publicationId: input.publicationId,
    title: input.title,
    contentMarkdown: input.contentMarkdown,
    ...(input.coverImageUrl === undefined || input.coverImageUrl === ''
      ? {}
      : { coverImage: input.coverImageUrl }),
  };
}

function isHashnodeImageContentType(contentType: string): contentType is 'image/jpeg' | 'image/png' {
  return contentType === 'image/jpeg' || contentType === 'image/png';
}

export interface HashnodeCoverImageInput {
  bytes: Uint8Array;
  contentType: string;
}

export function assertHashnodeCoverImage(input: HashnodeCoverImageInput): 'image/jpeg' | 'image/png' {
  if (!isHashnodeImageContentType(input.contentType)) {
    throw new HashnodeError(
      'content_rejected',
      'Hashnode cover images must be JPEG or PNG.',
      400,
    );
  }
  if (input.bytes.byteLength === 0) {
    throw new HashnodeError('content_rejected', 'Hashnode cover image is empty.', 400);
  }
  if (input.bytes.byteLength > HASHNODE_IMAGE_MAX_BYTES) {
    throw new HashnodeError(
      'content_rejected',
      `Hashnode cover image exceeds the ${HASHNODE_IMAGE_MAX_BYTES / (1024 * 1024)} MB limit.`,
      400,
    );
  }
  return input.contentType;
}

function readPresignedImageUpload(data: UnknownRecord): { uploadUrl: string; key: string } {
  const created = recordOf(data.createImageUploadURL);
  const presigned = created === null ? null : recordOf(created.presignedPut);
  const uploadUrl = presigned === null ? null : stringOf(presigned.url);
  const key = presigned === null ? null : stringOf(presigned.key);
  if (uploadUrl === null || key === null) {
    throw hashNodeError('api_error', 502, { detail: 'Hashnode returned an image upload without a URL or key.' });
  }
  return { uploadUrl, key };
}

function parseImageUploadUrl(uploadUrl: string): URL {
  let signedUrl: URL;
  try {
    signedUrl = new URL(uploadUrl);
  } catch {
    throw hashNodeError('api_error', 502, { detail: 'Hashnode returned an invalid image upload URL.' });
  }
  if (signedUrl.protocol !== 'https:') {
    throw hashNodeError('redirect_blocked', 502, { detail: 'Hashnode returned a non-https image upload URL.' });
  }
  if (signedUrl.port !== '' || signedUrl.username !== '' || signedUrl.password !== '') {
    throw hashNodeError('redirect_blocked', 502, { detail: 'Hashnode returned an image upload URL with a port or credentials.' });
  }
  return signedUrl;
}

async function publicUploadAddresses(signedUrl: URL): Promise<readonly string[]> {
  const resolved = await resolvePublicHost(signedUrl.hostname, lookup);
  if (resolved.ok) return resolved.addresses;
  if (resolved.reason === 'not-public') {
    throw hashNodeError('redirect_blocked', 502, { detail: 'Hashnode returned an image upload host that is not public.' });
  }
  throw hashNodeError('transient', 503, { detail: 'The Hashnode image upload host could not be resolved.' });
}

function sendCoverImage(
  signedUrl: URL,
  addresses: readonly string[],
  contentType: 'image/jpeg' | 'image/png',
  bytes: Uint8Array,
  options: HashnodeRequestOptions,
): Promise<Response> {
  const headers = { 'Content-Type': contentType };
  const timeoutMs = options.timeoutMs ?? OUTBOUND_UPLOAD_TIMEOUT_MS;
  if (options.fetchImpl !== undefined) {
    const init = { method: 'PUT', headers, body: new Uint8Array(bytes).buffer };
    return sendRequest(signedUrl.toString(), init, { ...options, operation: 'media', timeoutMs });
  }
  return requestPinned(signedUrl.toString(), addresses, {
    method: 'PUT',
    headers,
    body: bytes,
    timeoutMs,
    maxBytes: HASHNODE_UPLOAD_RESPONSE_MAX_BYTES,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}

async function putCoverImage(
  signedUrl: URL,
  contentType: 'image/jpeg' | 'image/png',
  bytes: Uint8Array,
  options: HashnodeRequestOptions,
): Promise<void> {
  const addresses = await publicUploadAddresses(signedUrl);
  let putResponse: Response;
  try {
    putResponse = await sendCoverImage(signedUrl, addresses, contentType, bytes, options);
  } catch (error) {
    throw thrownRequestError(error, options);
  }
  if (isRedirectResponse(putResponse)) {
    throw hashNodeError('redirect_blocked', putResponse.status === 0 ? 502 : putResponse.status);
  }
  if (putResponse.ok) return;
  let bodyText = '';
  try {
    bodyText = await putResponse.text();
  } catch {
    bodyText = '';
  }
  const detail = scrubDetail(bodyText, options.pat);
  const retryAfterSeconds = retryAfterSecondsOf(putResponse);
  if (putResponse.status === 429) {
    throw hashNodeError('rate_limited', putResponse.status, {
      detail,
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    });
  }
  if (putResponse.status === 408 || putResponse.status >= 500) {
    throw hashNodeError('transient', putResponse.status, { detail });
  }
  throw hashNodeError('api_error', putResponse.status, { detail });
}

function readConfirmedImage(data: UnknownRecord, key: string): HashnodeUploadedImage {
  const confirmed = recordOf(data.confirmImageUpload);
  const cdnUrl = confirmed === null ? null : httpsUrlOf(stringOf(confirmed.cdnUrl));
  if (confirmed === null || confirmed.ok !== true || cdnUrl === null) {
    throw hashNodeError('api_error', 502, { detail: 'Hashnode did not confirm the cover image upload.' });
  }
  return { key, cdnUrl };
}

export async function uploadHashnodeCoverImage(
  input: HashnodeCoverImageInput & {
    pat: string;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<HashnodeUploadedImage> {
  const pat = requireHashnodePat(input.pat);
  const contentType = assertHashnodeCoverImage(input);
  const options = requestOptionsOf(pat, 'media', input);
  const createData = await hashnodeGraphql(
    HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION,
    { input: { contentType } },
    options,
  );
  const { uploadUrl, key } = readPresignedImageUpload(createData);
  const signedUrl = parseImageUploadUrl(uploadUrl);
  await putCoverImage(signedUrl, contentType, input.bytes, options);
  const confirmData = await hashnodeGraphql(
    HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION,
    { input: { key } },
    options,
  );
  return readConfirmedImage(confirmData, key);
}

function trimTrailingSlashes(value: string): string {
  let result = value;
  while (result.endsWith('/')) result = result.slice(0, -1);
  return result;
}

function publicPostUrlOf(input: {
  rawUrl: string | null;
  slug: string | null;
  publicationUrl?: string | null;
  publicationHost?: string | null;
}): string | null {
  const fallbackBase = (() => {
    const direct = httpsUrlOf(input.publicationUrl ?? null);
    if (direct !== null) return trimTrailingSlashes(direct);
    const host = normalizeHost(input.publicationHost ?? null);
    return host === null ? null : `https://${host}`;
  })();
  if (input.rawUrl !== null) {
    const raw = input.rawUrl.trim();
    if (raw !== '') {
      const resolved = (() => {
        try {
          return new URL(raw, fallbackBase ?? undefined);
        } catch {
          return null;
        }
      })();
      if (resolved !== null && (resolved.protocol === 'https:' || resolved.protocol === 'http:') && resolved.hostname !== '') {
        resolved.protocol = 'https:';
        return resolved.toString();
      }
    }
  }
  if (input.slug !== null && fallbackBase !== null) {
    return `${fallbackBase}/${encodeURIComponent(input.slug)}`;
  }
  return null;
}

export interface PublishHashnodePostInput {
  pat: string;
  publicationId: string;
  publicationUrl?: string | null;
  publicationHost?: string | null;
  title: string;
  contentMarkdown: string;
  coverImageUrl?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function publishHashnodePost(
  input: PublishHashnodePostInput,
): Promise<HashnodePublishedPost> {
  const pat = requireHashnodePat(input.pat);
  const publicationId = requireHashnodePublicationId(input.publicationId);
  const variables = {
    input: buildHashnodePublishInput({
      publicationId,
      title: input.title,
      contentMarkdown: input.contentMarkdown,
      coverImageUrl: input.coverImageUrl,
    }),
  };
  const options = requestOptionsOf(pat, 'publish', input);
  const data = await hashnodeGraphql(HASHNODE_PUBLISH_POST_MUTATION, variables, options);
  const payload = recordOf(data.publishPost);
  const post = payload === null ? null : recordOf(payload.post);
  if (post === null) throw hashNodeError('publish_unknown', 200);
  const id = stringOf(post.id);
  const slug = stringOf(post.slug);
  const rawUrl = stringOf(post.url);
  const url = publicPostUrlOf({
    rawUrl,
    slug,
    publicationUrl: input.publicationUrl,
    publicationHost: input.publicationHost,
  });
  if (url === null || (id === null && slug === null && rawUrl === null)) {
    throw hashNodeError('publish_unknown', 200);
  }
  let postId = url;
  if (id !== null) postId = id;
  else if (slug !== null) postId = slug;
  return {
    id: postId,
    slug: slug ?? url,
    url,
  };
}

export interface CreateHashnodePostInput {
  pat: string;
  publicationId: string;
  publicationUrl?: string | null;
  publicationHost?: string | null;
  title: string;
  content: string;
  coverImage?: HashnodeCoverImageInput | null;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

function publishRequestOf(
  input: CreateHashnodePostInput,
  pat: string,
  publicationId: string,
  title: string,
  contentMarkdown: string,
  coverImageUrl: string | undefined,
): PublishHashnodePostInput {
  return {
    pat,
    publicationId,
    ...(input.publicationUrl === undefined ? {} : { publicationUrl: input.publicationUrl }),
    ...(input.publicationHost === undefined ? {} : { publicationHost: input.publicationHost }),
    title,
    contentMarkdown,
    ...(coverImageUrl === undefined ? {} : { coverImageUrl }),
    ...requestOverridesOf(input),
  };
}

export async function createHashnodePost(
  input: CreateHashnodePostInput,
): Promise<HashnodePublishedPost> {
  const pat = requireHashnodePat(input.pat);
  const publicationId = requireHashnodePublicationId(input.publicationId);
  const title = assertHashnodeTitle(input.title);
  const contentMarkdown = buildHashnodeMarkdown(assertHashnodeContent(input.content));
  let coverImageUrl: string | undefined;
  if (input.coverImage !== undefined && input.coverImage !== null) {
    const uploaded = await uploadHashnodeCoverImage({
      ...input.coverImage,
      pat,
      ...requestOverridesOf(input),
    });
    coverImageUrl = uploaded.cdnUrl;
  }
  return publishHashnodePost(publishRequestOf(input, pat, publicationId, title, contentMarkdown, coverImageUrl));
}

export const hashNodeQueries = {
  me: HASHNODE_ME_QUERY,
  publications: HASHNODE_PUBLICATIONS_QUERY,
  publication: HASHNODE_PUBLICATION_QUERY,
  publicationMembers: HASHNODE_PUBLICATION_MEMBERS_QUERY,
  publishPost: HASHNODE_PUBLISH_POST_MUTATION,
  createImageUploadURL: HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION,
  confirmImageUpload: HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION,
};
