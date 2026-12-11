import { Memo, PrivateKey } from '@hiveio/dhive';
import { withCallSignal } from '@/lib/call-signal';

const THREESPEAK_STUDIO_ENDPOINT = 'https://studio.3speak.tv';
export const THREESPEAK_TUS_ENDPOINT = 'https://uploads.3speak.tv/files/';
const THREESPEAK_WATCH_ORIGIN = 'https://3speak.tv';
const THREESPEAK_COMMUNITY_ID = 'hive-181335';

const THREESPEAK_TITLE_MAX_CHARS = 200;

export const THREESPEAK_VIDEO_MAX_BYTES = 2 * 1024 * 1024 * 1024;

const JSON_TIMEOUT_MS = 30_000;

export class ThreespeakError extends Error {
  readonly code: 'invalid_credentials' | 'login_failed' | 'upload_failed' | 'register_failed' | 'publish_failed' | 'unknown';
  readonly status?: number;

  constructor(code: ThreespeakError['code'], message: string, options?: { cause?: unknown; status?: number }) {
    super(message);
    this.name = 'ThreespeakError';
    this.code = code;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
    if (options?.status !== undefined) this.status = options.status;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const HIVE_USERNAME_PATTERN = /^[a-z]([a-z0-9]|[-.][a-z0-9]){2,15}$/;

function normalizeHiveUsername(username: string): string {
  const normalized = username.trim().toLowerCase();
  if (!HIVE_USERNAME_PATTERN.test(normalized)) {
    throw new ThreespeakError('invalid_credentials', 'Invalid Hive username.');
  }
  return normalized;
}

function readString(body: Record<string, unknown>, key: string): string | null {
  const value = body[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

async function readJsonBody(response: Response): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return {};
  }
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

export async function loginToThreespeak(
  username: string,
  postingKey: string,
  fetchFn: typeof fetch = fetch,
  callSignal?: AbortSignal,
): Promise<{ username: string; accessToken: string }> {
  const normalized = normalizeHiveUsername(username);
  let privateKey: InstanceType<typeof PrivateKey>;
  try {
    privateKey = PrivateKey.fromString(postingKey.trim());
  } catch {
    throw new ThreespeakError('invalid_credentials', 'Invalid Hive posting key.');
  }

  let response: Response;
  try {
    response = await fetchFn(
      `${THREESPEAK_STUDIO_ENDPOINT}/mobile/login?username=${encodeURIComponent(normalized)}`,
      {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
        signal: withCallSignal(callSignal, JSON_TIMEOUT_MS),
      },
    );
  } catch (error) {
    throw new ThreespeakError('login_failed', `3Speak login failed: ${errorMessage(error)}`, { cause: error });
  }
  if (response.status === 404) {
    throw new ThreespeakError('invalid_credentials', 'Unknown Hive username.');
  }
  if (!response.ok) {
    throw new ThreespeakError('login_failed', `3Speak login failed (HTTP ${response.status}).`, { status: response.status });
  }
  const memo = readString(await readJsonBody(response), 'memo');
  if (memo === null) {
    throw new ThreespeakError('login_failed', '3Speak login returned no memo.');
  }
  let accessToken: string;
  try {
    accessToken = Memo.decode(privateKey, memo);
  } catch {
    throw new ThreespeakError(
      'invalid_credentials',
      'Could not decrypt the 3Speak login memo with this posting key.',
    );
  }
  if (accessToken.startsWith('#')) accessToken = accessToken.slice(1);
  if (accessToken === '') {
    throw new ThreespeakError('invalid_credentials', '3Speak login returned an empty access token.');
  }
  return { username: normalized, accessToken };
}

export function parseMp4DurationSeconds(buffer: Buffer): number | null {
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const size = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    if (size < 8 || offset + size > buffer.length) return null;
    if (type === 'moov') return parseMvhd(buffer.subarray(offset + 8, offset + size));
    offset += size;
  }
  return null;
}

function parseMvhd(moov: Buffer): number | null {
  let offset = 0;
  while (offset + 8 <= moov.length) {
    const size = moov.readUInt32BE(offset);
    const type = moov.toString('latin1', offset + 4, offset + 8);
    if (size < 8 || offset + size > moov.length) return null;
    if (type === 'mvhd') {
      const box = moov.subarray(offset, offset + size);
      if (box.length < 9) return null;
      const version = box.readUInt8(8);
      if (version === 0) {
        if (box.length < 28) return null;
        const timescale = box.readUInt32BE(20);
        if (timescale === 0) return null;
        return box.readUInt32BE(24) / timescale;
      }
      if (version === 1) {
        if (box.length < 40) return null;
        const timescale = box.readUInt32BE(28);
        if (timescale === 0) return null;
        const duration = box.readBigUInt64BE(32);
        return Number(duration) / timescale;
      }
      return null;
    }
    offset += size;
  }
  return null;
}

export interface ThreespeakUploadInfoInput {
  videoUrl: string;
  oFilename: string;
  size: number;
  duration: number;
  thumbnail: string;
  owner: string;
  isReel: boolean;
}

export async function registerThreespeakVideo(
  accessToken: string,
  input: ThreespeakUploadInfoInput,
  fetchFn: typeof fetch = fetch,
  callSignal?: AbortSignal,
): Promise<{ videoId: string; thumbnail: string | null }> {
  let response: Response;
  try {
    response = await fetchFn(`${THREESPEAK_STUDIO_ENDPOINT}/mobile/api/upload_info`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        filename: input.videoUrl,
        oFilename: input.oFilename,
        size: input.size,
        duration: input.duration,
        thumbnail: input.thumbnail,
        owner: input.owner,
        isReel: input.isReel,
      }),
      signal: withCallSignal(callSignal, JSON_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ThreespeakError('register_failed', `3Speak upload_info failed: ${errorMessage(error)}`, { cause: error });
  }
  if (!response.ok) {
    throw new ThreespeakError('register_failed', `3Speak upload_info failed (HTTP ${response.status}).`, {
      status: response.status,
    });
  }
  const body = await readJsonBody(response);
  const videoId = readString(body, '_id');
  if (videoId === null) {
    throw new ThreespeakError('register_failed', '3Speak upload_info returned no video id.');
  }
  return { videoId, thumbnail: readString(body, 'thumbnail') };
}

export interface ThreespeakPublishMetadataInput {
  videoId: string;
  title: string;
  description: string;
  tags: string[];
  thumbnail: string;
}

export async function updateThreespeakVideoInfo(
  accessToken: string,
  input: ThreespeakPublishMetadataInput,
  fetchFn: typeof fetch = fetch,
  callSignal?: AbortSignal,
): Promise<{ permlink: string | null }> {
  let response: Response;
  try {
    response = await fetchFn(`${THREESPEAK_STUDIO_ENDPOINT}/mobile/api/update_info`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        beneficiaries: '',
        description: input.description,
        videoId: input.videoId,
        title: input.title,
        isNsfwContent: false,
        tags: input.tags.join(','),
        thumbnail: input.thumbnail,
        communityID: THREESPEAK_COMMUNITY_ID,
      }),
      signal: withCallSignal(callSignal, JSON_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ThreespeakError('publish_failed', `3Speak update_info failed: ${errorMessage(error)}`, { cause: error });
  }
  if (!response.ok) {
    throw new ThreespeakError('publish_failed', `3Speak update_info failed (HTTP ${response.status}).`, {
      status: response.status,
    });
  }
  return { permlink: readString(await readJsonBody(response), 'permlink') };
}

export function extractHashtags(caption: string): string[] {
  const tags: string[] = [];
  for (const match of caption.matchAll(/#([A-Za-z0-9_-]+)/g)) {
    const tag = match[1].toLowerCase();
    if (!tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

export function threespeakWatchUrl(owner: string, permlink: string): string {
  return `${THREESPEAK_WATCH_ORIGIN}/watch?v=${owner}/${permlink}`;
}

export interface PublishThreespeakUploadedInput {
  username: string;
  postingKey: string;
  videoUrl: string;
  filename: string;
  size: number;
  duration: number;
  caption: string;
  signal?: AbortSignal;
}

export async function publishThreespeakUploadedVideo(
  input: PublishThreespeakUploadedInput,
  fetchFn: typeof fetch = fetch,
): Promise<{ videoId: string; permalink: string | null }> {
  const { username, accessToken } = await loginToThreespeak(input.username, input.postingKey, fetchFn, input.signal);
  const { videoId } = await registerThreespeakVideo(
    accessToken,
    {
      videoUrl: input.videoUrl,
      oFilename: input.filename,
      size: input.size,
      duration: input.duration,
      thumbnail: '',
      owner: username,
      isReel: false,
    },
    fetchFn,
    input.signal,
  );
  const title = input.caption.split('\n')[0].trim().slice(0, THREESPEAK_TITLE_MAX_CHARS);
  const tags = ['threespeak', ...extractHashtags(input.caption)];
  const { permlink } = await updateThreespeakVideoInfo(
    accessToken,
    {
      videoId,
      title: title === '' ? videoId : title,
      description: input.caption,
      tags,
      thumbnail: '',
    },
    fetchFn,
    input.signal,
  );
  return { videoId, permalink: permlink === null ? null : threespeakWatchUrl(username, permlink) };
}
