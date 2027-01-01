import { withCallSignal } from '@/lib/call-signal';
import { mapWithConcurrency } from '@/lib/concurrency';
import { LinkedInError as LinkedinError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { scrubErrorText } from '@/lib/scrub-error-text';
export { LinkedInError as LinkedinError } from '@/lib/errors';

export const LINKEDIN_API_VERSION = '202609';
export const LINKEDIN_VIDEO_MAX_BYTES = 5 * 1024 * 1024 * 1024;

export const LINKEDIN_SCOPES = ['openid', 'profile', 'w_member_social'] as const;

const LINKEDIN_API = 'https://api.linkedin.com';
const LINKEDIN_AUTH = 'https://www.linkedin.com/oauth/v2';
const LINKEDIN_JSON_TIMEOUT_MS = 15_000;
const LINKEDIN_UPLOAD_TIMEOUT_MS = 120_000;
const ORGANIZATION_NAME_CONCURRENCY = 5;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new LinkedinError(`LINKEDIN_ENV_MISSING: ${name} is not defined`, 500);
  }
  return value;
}

function linkedinHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Linkedin-Version': LINKEDIN_API_VERSION,
    'X-Restli-Protocol-Version': '2.0.0',
  };
}

export function buildLinkedInAuthorizationUrl(state: string, redirectUriOverride?: string): string {
  const clientId = requireEnv('LINKEDIN_CLIENT_ID');
  const redirectUri = redirectUriOverride ?? requireEnv('LINKEDIN_REDIRECT_URI');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    scope: LINKEDIN_SCOPES.join(' '),
  });
  return `${LINKEDIN_AUTH}/authorization?${params.toString()}`;
}

export interface LinkedinToken {
  access_token: string;
  expires_in: number;
  refresh_token: string | null;
  refresh_token_expires_in: number | null;
  scopes: string[];
}

function readRefreshToken(payload: Record<string, unknown>): string | null {
  return typeof payload.refresh_token === 'string' && payload.refresh_token !== '' ? payload.refresh_token : null;
}

function readRefreshTokenExpiresIn(payload: Record<string, unknown>): number | null {
  const value = payload.refresh_token_expires_in;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function readScopes(payload: Record<string, unknown>): string[] {
  return typeof payload.scope === 'string' ? payload.scope.split(/[\s,]+/).filter((scope) => scope !== '') : [];
}

async function postLinkedInToken(
  params: Record<string, string>,
  failureCode: string,
  failureStatus: (status: number) => number,
): Promise<LinkedinToken> {
  const body = new URLSearchParams({
    ...params,
    client_id: requireEnv('LINKEDIN_CLIENT_ID'),
    client_secret: requireEnv('LINKEDIN_CLIENT_SECRET'),
  });
  const response = await fetch(`${LINKEDIN_AUTH}/accessToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(LINKEDIN_JSON_TIMEOUT_MS),
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || typeof payload.access_token !== 'string' || payload.access_token === '') {
    throw new LinkedinError(`${failureCode}: status ${response.status}`, failureStatus(response.status));
  }
  const expiresIn = payload.expires_in;
  return {
    access_token: payload.access_token,
    expires_in: typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 5_184_000,
    refresh_token: readRefreshToken(payload),
    refresh_token_expires_in: readRefreshTokenExpiresIn(payload),
    scopes: readScopes(payload),
  };
}

export async function exchangeLinkedInCodeForToken(code: string, redirectUriOverride?: string): Promise<LinkedinToken> {
  return postLinkedInToken(
    {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUriOverride ?? requireEnv('LINKEDIN_REDIRECT_URI'),
    },
    'LINKEDIN_TOKEN_FAILED',
    () => 401,
  );
}

async function refreshLinkedInAccessToken(refreshToken: string): Promise<LinkedinToken> {
  return postLinkedInToken(
    { grant_type: 'refresh_token', refresh_token: refreshToken },
    'LINKEDIN_TOKEN_REFRESH_FAILED',
    (status) => (status === 400 || status === 401 ? 401 : 502),
  );
}

export async function refreshLinkedInTokenFromPayload(
  tokens: { access_token?: unknown; refresh_token?: unknown },
): Promise<{ accessToken: string; refreshToken?: string; refreshTokenExpiresAt?: number; expiresInSeconds: number }> {
  const refreshToken = typeof tokens.refresh_token === 'string' ? tokens.refresh_token : '';
  if (refreshToken === '') {
    throw new LinkedinError(
      'LINKEDIN_REFRESH_TOKEN_MISSING: no refresh credential is stored. Reconnect the account.',
      401,
    );
  }
  const refreshed = await refreshLinkedInAccessToken(refreshToken);
  return {
    accessToken: refreshed.access_token,
    ...(refreshed.refresh_token !== null ? { refreshToken: refreshed.refresh_token } : {}),
    ...(refreshed.refresh_token_expires_in !== null
      ? { refreshTokenExpiresAt: Date.now() + refreshed.refresh_token_expires_in * 1000 }
      : {}),
    expiresInSeconds: refreshed.expires_in,
  };
}

export async function fetchLinkedInMemberProfile(
  accessToken: string,
): Promise<{ id: string; name: string | null; picture: string | null }> {
  const response = await fetch(`${LINKEDIN_API}/v2/userinfo`, {
    headers: linkedinHeaders(accessToken),
    signal: AbortSignal.timeout(LINKEDIN_JSON_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new LinkedinError(`LINKEDIN_PROFILE_FAILED: status ${response.status}`, response.status);
  }
  const body = (await response.json()) as { sub?: string; name?: string; picture?: unknown };
  if (!body.sub) {
    throw new LinkedinError('LINKEDIN_PROFILE_FAILED: missing sub', 502);
  }
  const picture = typeof body.picture === 'string' && body.picture !== '' ? body.picture : null;
  return { id: body.sub, name: body.name ?? null, picture };
}

export interface LinkedinOrganization {
  id: string;
  name: string | null;
}

const ORGANIZATION_SCOPES: ReadonlySet<string> = new Set(['rw_organization_admin', 'r_organization_admin']);

export function canListLinkedInOrganizations(scopes: readonly string[]): boolean {
  return scopes.some((scope) => ORGANIZATION_SCOPES.has(scope));
}

async function organizationReadError(response: Response): Promise<LinkedinError> {
  const body = await response.text().catch(() => '');
  const detail = scrubErrorText(body, 300);
  const summary = `LINKEDIN_ORGS_FAILED: status ${response.status}`;
  return new LinkedinError(detail === '' ? summary : `${summary}: ${detail}`, response.status);
}

async function fetchLinkedInOrganizationName(accessToken: string, organizationUrn: string): Promise<string | null> {
  const id = organizationUrn.slice(organizationUrn.lastIndexOf(':') + 1);
  const response = await fetch(`${LINKEDIN_API}/rest/organizations/${encodeURIComponent(id)}`, {
    headers: linkedinHeaders(accessToken),
    signal: AbortSignal.timeout(LINKEDIN_JSON_TIMEOUT_MS),
  });
  if (!response.ok) throw await organizationReadError(response);
  const body = (await response.json()) as { localizedName?: unknown };
  return typeof body.localizedName === 'string' && body.localizedName !== '' ? body.localizedName : null;
}

export async function fetchLinkedInAdminOrganizations(accessToken: string): Promise<LinkedinOrganization[]> {
  const response = await fetch(
    `${LINKEDIN_API}/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED`,
    {
      headers: linkedinHeaders(accessToken),
      signal: AbortSignal.timeout(LINKEDIN_JSON_TIMEOUT_MS),
    },
  );
  if (!response.ok) throw await organizationReadError(response);
  const body = (await response.json()) as { elements?: Array<{ organization?: unknown; organizationTarget?: unknown }> };
  const ids = (body.elements ?? [])
    .flatMap((element) => [element.organization, element.organizationTarget])
    .filter((id): id is string => typeof id === 'string' && id.startsWith('urn:li:organization:'));
  return mapWithConcurrency([...new Set(ids)], ORGANIZATION_NAME_CONCURRENCY, async (id) => ({
    id,
    name: await fetchLinkedInOrganizationName(accessToken, id).catch((error: unknown) => {
      logger.warn('[linkedin] page name could not be read, connecting the page without it', {
        organization: id,
        reason: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
  }));
}

interface LinkedinUploadInstruction {
  uploadUrl: string;
  firstByte: number;
  lastByte: number;
  partNumber: number;
}

export interface LinkedinVideoUpload {
  video: string;
  uploadToken: string;
  uploadInstructions: LinkedinUploadInstruction[];
  uploadUrlsExpireAt?: number;
}

export async function initializeLinkedInVideoUpload(
  accessToken: string,
  ownerUrn: string,
  sizeBytes: number,
  mimeType: string,
): Promise<LinkedinVideoUpload> {
  if (sizeBytes > LINKEDIN_VIDEO_MAX_BYTES) {
    throw new LinkedinError('LINKEDIN_VIDEO_TOO_LARGE: max 5GB', 400);
  }
  const response = await fetch(`${LINKEDIN_API}/rest/videos?action=initializeUpload`, {
    method: 'POST',
    headers: { ...linkedinHeaders(accessToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      initializeUploadRequest: { owner: ownerUrn, fileSizeBytes: sizeBytes, uploadCaptions: false, uploadThumbnail: false },
    }),
    signal: AbortSignal.timeout(LINKEDIN_JSON_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new LinkedinError(`LINKEDIN_INIT_FAILED: status ${response.status}`, response.status);
  }
  const body = (await response.json()) as { value?: LinkedinVideoUpload };
  if (!body.value?.video || !body.value.uploadInstructions) {
    throw new LinkedinError('LINKEDIN_INIT_FAILED: missing value', 502);
  }
  void mimeType;
  return body.value;
}

export async function finalizeLinkedInVideoUpload(
  accessToken: string,
  videoUrn: string,
  uploadToken: string,
  uploadedPartIds: string[],
): Promise<void> {
  const response = await fetch(`${LINKEDIN_API}/rest/videos?action=finalizeUpload`, {
    method: 'POST',
    headers: { ...linkedinHeaders(accessToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      finalizeUploadRequest: { video: videoUrn, uploadToken, uploadedPartIds },
    }),
    signal: AbortSignal.timeout(LINKEDIN_JSON_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new LinkedinError(`LINKEDIN_FINALIZE_FAILED: status ${response.status}`, response.status);
  }
}

export async function uploadLinkedInImage(
  accessToken: string,
  ownerUrn: string,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(`${LINKEDIN_API}/rest/images?action=initializeUpload`, {
    method: 'POST',
    headers: { ...linkedinHeaders(accessToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ initializeUploadRequest: { owner: ownerUrn } }),
    signal: withCallSignal(signal, LINKEDIN_JSON_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new LinkedinError(`LINKEDIN_INIT_FAILED: status ${response.status}`, response.status);
  }
  const body = (await response.json().catch(() => ({}))) as { value?: { uploadUrl?: unknown; image?: unknown } };
  const uploadUrl = body.value?.uploadUrl;
  const image = body.value?.image;
  if (typeof uploadUrl !== 'string' || typeof image !== 'string') {
    throw new LinkedinError('LINKEDIN_INIT_FAILED: missing value', 502);
  }
  const put = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(bytes),
    signal: withCallSignal(signal, LINKEDIN_UPLOAD_TIMEOUT_MS),
  });
  if (!put.ok) {
    throw new LinkedinError(`LINKEDIN_PART_FAILED: image status ${put.status}`, put.status);
  }
  return image;
}

interface PostRequestBody {
  author: string;
  commentary: string;
  visibility: string;
  distribution: { feedDistribution: string; targetEntities: string[]; thirdPartyDistributionChannels: string[] };
  content: { media: { id: string; title?: string } } | { multiImage: { images: { id: string }[] } };
  lifecycleState: string;
  isReshareDisabledByAuthor: boolean;
}

export class LinkedinPublishResponseError extends LinkedinError {
  constructor(message: string, statusCode: number) {
    super(message, statusCode);
    this.name = 'LinkedinPublishResponseError';
  }
}

async function createPost(
  accessToken: string,
  requestBody: PostRequestBody,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(`${LINKEDIN_API}/rest/posts`, {
    method: 'POST',
    headers: { ...linkedinHeaders(accessToken), 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
    signal: withCallSignal(signal, LINKEDIN_JSON_TIMEOUT_MS),
  });
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => ({}))) as { message?: string };
    throw new LinkedinError(
      `LINKEDIN_POST_FAILED: ${errorBody.message ?? `status ${response.status}`}`,
      response.status,
    );
  }
  const body = (await response.json().catch(() => ({}))) as { id?: string };
  const headerId = response.headers.get('x-restli-id');
  const postId = typeof body.id === 'string' && body.id !== '' ? body.id : headerId;
  if (postId === null || postId === '') {
    throw new LinkedinPublishResponseError('LINKEDIN_POST_FAILED: missing post id', 502);
  }
  return postId;
}

export async function createLinkedInMemberPost(
  accessToken: string,
  memberId: string,
  mediaUrn: string | string[],
  commentary: string,
  signal?: AbortSignal,
): Promise<string> {
  const content = Array.isArray(mediaUrn)
    ? { multiImage: { images: mediaUrn.map((id) => ({ id })) } }
    : { media: { id: mediaUrn } };
  return createPost(accessToken, {
    author: `urn:li:person:${memberId}`,
    commentary,
    visibility: 'PUBLIC',
    distribution: {
      feedDistribution: 'MAIN_FEED',
      targetEntities: [],
      thirdPartyDistributionChannels: [],
    },
    content,
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByAuthor: false,
  }, signal);
}

export async function createLinkedInOrganizationPost(
  accessToken: string,
  organizationUrn: string,
  mediaUrn: string | string[],
  commentary: string,
  signal?: AbortSignal,
): Promise<string> {
  const content = Array.isArray(mediaUrn)
    ? { multiImage: { images: mediaUrn.map((id) => ({ id })) } }
    : { media: { id: mediaUrn } };
  return createPost(accessToken, {
    author: organizationUrn,
    commentary,
    visibility: 'PUBLIC',
    distribution: {
      feedDistribution: 'MAIN_FEED',
      targetEntities: [],
      thirdPartyDistributionChannels: [],
    },
    content,
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByAuthor: false,
  }, signal);
}

export async function getLinkedInSocialActions(accessToken: string, postUrn: string): Promise<unknown> {
  const response = await fetch(`${LINKEDIN_API}/rest/socialActions/${encodeURIComponent(postUrn)}`, {
    headers: linkedinHeaders(accessToken),
    signal: AbortSignal.timeout(LINKEDIN_JSON_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new LinkedinError(`LinkedIn social actions failed (${response.status})`, response.status);
  }
  return response.json();
}
