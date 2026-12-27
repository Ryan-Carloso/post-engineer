import { scrubErrorText } from './scrub-error-text';
import { TIMEOUT_CONFIG, withTimeout } from './timeout';

type AtpLoginResponse = {
  success: boolean;
  data?: {
    did: string;
    handle?: string;
    accessJwt?: string;
    emailConfirmed?: boolean;
    didDoc?: unknown;
  };
};

export type BlueskySession = {
  did: string;
  handle: string;
  accessJwt: string;
  pdsHost: string;
  emailConfirmed: boolean | undefined;
};

export function pdsHostFromDidDoc(didDoc: unknown): string | null {
  if (typeof didDoc !== 'object' || didDoc === null) return null;
  const service = (didDoc as { service?: unknown }).service;
  if (!Array.isArray(service)) return null;
  for (const item of service) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as { id?: unknown; serviceEndpoint?: unknown };
    if (typeof rec.id !== 'string' || !rec.id.endsWith('#atproto_pds')) continue;
    if (typeof rec.serviceEndpoint !== 'string') continue;
    try {
      const host = new URL(rec.serviceEndpoint).hostname;
      return host === '' ? null : host;
    } catch {
      return null;
    }
  }
  return null;
}
type AtpAgentLike = {
  login: (args: { identifier: string; password: string }) => Promise<AtpLoginResponse>;
};

async function createAtpAgent(service: string, fetchImpl?: typeof fetch): Promise<AtpAgentLike> {
  const mod = (await import('@atproto/api')) as {
    AtpAgent: new (args: { service: string; fetch?: typeof fetch }) => AtpAgentLike;
  };
  return new mod.AtpAgent(fetchImpl === undefined ? { service } : { service, fetch: fetchImpl });
}

export const BLUESKY_CAPTION_MAX_GRAPHEMES = 300;
export const BLUESKY_VIDEO_MAX_BYTES = 100_000_000;
export const BLUESKY_VIDEO_MAX_SECONDS = 180;

interface GraphemeSegmentData {
  segment: string;
}
interface GraphemeSegmenter {
  segment(input: string): Iterable<GraphemeSegmentData>;
}

function getGraphemeSegmenter(): GraphemeSegmenter {
  const intlSegmenter = (
    Intl as unknown as { Segmenter?: new (locale: string, options: { granularity: string }) => GraphemeSegmenter }
  ).Segmenter;
  if (!intlSegmenter) {
    throw new BlueskyError('unknown', 'Intl.Segmenter is not available in this runtime.');
  }
  return new intlSegmenter('und', { granularity: 'grapheme' });
}

export class BlueskyError extends Error {
  readonly code:
    | 'invalid_credentials'
    | 'upload_failed'
    | 'processing_failed'
    | 'rate_limited'
    | 'email_not_verified'
    | 'post_failed'
    | 'unknown';

  readonly detail?: string;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly remoteTerminal?: boolean;

  constructor(
    code: BlueskyError['code'],
    message: string,
    options?: {
      cause?: unknown;
      detail?: string;
      status?: number;
      retryAfterSeconds?: number;
      remoteTerminal?: boolean;
    },
  ) {
    super(message);
    this.name = 'BlueskyError';
    this.code = code;
    if (options?.detail !== undefined && options.detail.trim() !== '') this.detail = options.detail;
    if (options?.status !== undefined) this.status = options.status;
    if (options?.retryAfterSeconds !== undefined) this.retryAfterSeconds = options.retryAfterSeconds;
    if (options?.remoteTerminal === true) this.remoteTerminal = true;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export function countBlueskyGraphemes(text: string): number {
  const segmenter = getGraphemeSegmenter();
  let count = 0;
  for (const _ of segmenter.segment(text)) {
    count += 1;
  }
  return count;
}

export function truncateBlueskyCaption(caption: string): string {
  if (countBlueskyGraphemes(caption) <= BLUESKY_CAPTION_MAX_GRAPHEMES) {
    return caption;
  }
  const segmenter = getGraphemeSegmenter();
  const graphemes = Array.from(segmenter.segment(caption), (segment) => segment.segment);
  return graphemes.slice(0, BLUESKY_CAPTION_MAX_GRAPHEMES - 1).join('') + '…';
}

export function validateVideoForBluesky(video: {
  sizeBytes: number;
  durationSeconds: number;
  mimeType: string;
}): { ok: true } | { ok: false; reason: string } {
  if (video.mimeType !== 'video/mp4') {
    return { ok: false, reason: 'Bluesky only accepts MP4 videos.' };
  }
  if (video.sizeBytes > BLUESKY_VIDEO_MAX_BYTES) {
    return { ok: false, reason: 'Bluesky video limit is 100MB.' };
  }
  if (video.durationSeconds > BLUESKY_VIDEO_MAX_SECONDS) {
    return { ok: false, reason: 'Bluesky video limit is 3 min.' };
  }
  return { ok: true };
}

export async function loginToBluesky(
  handle: string,
  appPassword: string,
): Promise<{ did: string; handle: string }> {
  const session = await loginToBlueskySession(handle, appPassword);
  return { did: session.did, handle: session.handle };
}

export function blueskyUpstreamDetail(
  step: string,
  status: number | undefined,
  errorName: string,
  message: string,
): string {
  const cleanName = errorName.replace(/\s+/g, ' ').trim().slice(0, 80);
  const parts = [`${step}:`];
  if (status !== undefined) parts.push(`HTTP ${status}`);
  if (cleanName !== '') parts.push(cleanName);
  const head = parts.join(' ');
  const separator = status === undefined && cleanName === '' ? ' ' : ': ';
  const cappedMessage = message.replace(/\s+/g, ' ').trim().slice(0, Math.max(0, 300 - head.length - separator.length));
  const detail = cappedMessage === '' ? head : `${head}${separator}${cappedMessage}`;
  return scrubErrorText(detail, 300).slice(0, 300);
}

function loginUpstreamOf(error: unknown, message: string): { detail: string; status?: number } {
  const record = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : {};
  const status = typeof record.status === 'number' && Number.isFinite(record.status) ? record.status : undefined;
  const errorName = typeof record.error === 'string' ? record.error : '';
  return {
    detail: blueskyUpstreamDetail('login', status, errorName, message),
    ...(status === undefined ? {} : { status }),
  };
}

export async function loginToBlueskySession(
  handle: string,
  appPassword: string,
): Promise<BlueskySession> {
  const loginAbort = new AbortController();
  const agent = await createAtpAgent(
    'https://bsky.social',
    (input, init) => {
      const requestSignal = input instanceof Request ? input.signal : undefined;
      const callerSignals = [init?.signal, requestSignal].filter(
        (candidate): candidate is AbortSignal => candidate !== undefined && candidate !== null,
      );
      return fetch(input, {
        ...init,
        signal: AbortSignal.any([...callerSignals, loginAbort.signal]),
      });
    },
  );
  try {
    const response = await withTimeout(
      agent.login({
        identifier: handle,
        password: appPassword,
      }),
      { timeoutMs: TIMEOUT_CONFIG.CONNECTION_TIMEOUT, abortController: loginAbort },
    );
    if (!response.success || !response.data?.did || !response.data.accessJwt) {
      throw new BlueskyError('invalid_credentials', 'Bluesky login failed.');
    }
    const pdsHost = pdsHostFromDidDoc(response.data.didDoc);
    if (pdsHost === null) {
      throw new BlueskyError('unknown', 'Bluesky session is missing the PDS host.');
    }
    const emailConfirmed =
      typeof response.data.emailConfirmed === 'boolean' ? response.data.emailConfirmed : undefined;
    return {
      did: response.data.did,
      handle: response.data.handle ?? handle,
      accessJwt: response.data.accessJwt,
      pdsHost,
      emailConfirmed,
    };
  } catch (error) {
    if (error instanceof BlueskyError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const upstream = loginUpstreamOf(error, message);
    if (/invalid identifier or password|authentication/i.test(message)) {
      throw new BlueskyError('invalid_credentials', 'Invalid Bluesky handle or app password.', upstream);
    }
    throw new BlueskyError(
      upstream.status === 429 ? 'rate_limited' : 'unknown',
      'Bluesky login failed.',
      { ...upstream, cause: error },
    );
  }
}
