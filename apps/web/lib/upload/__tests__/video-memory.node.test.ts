import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn(), touchSocialAccount: vi.fn(), updateSocialAccountTokens: vi.fn() }));
vi.mock('@/lib/upload/fresh-token', () => ({ getFreshSocialAccountTokens: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })) }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/ssrf/resolve-public-host', () => ({ resolvePublicHost: vi.fn(async () => ({ ok: true, addresses: ['93.184.215.14'] })) }));
vi.mock('@/lib/ssrf/pinned-request', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ssrf/pinned-request')>()),
  requestPinned: vi.fn(),
}));
vi.mock('@atproto/api', () => ({
  AtpAgent: class {
    login = async () => ({
      success: true,
      data: {
        did: 'did:plc:abc',
        handle: 'me.bsky.social',
        accessJwt: 'jwt-1',
        emailConfirmed: true,
        didDoc: { service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example' }] },
      },
    });
  },
}));

import type { SocialProvider } from '@/lib/contracts/providers';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { requestPinned } from '@/lib/ssrf/pinned-request';
import { getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';
import { PUBLISH_HANDLERS } from '@/lib/upload/publish-handlers';

const MB = 1024 * 1024;
const VIDEO_BYTES = 9 * MB;
const LINKEDIN_PART_BYTES = 4 * MB;

function mp4(): Buffer<ArrayBuffer> {
  const video = Buffer.from(Uint8Array.from({ length: VIDEO_BYTES }, (_, index) => (index * 31 + (index >> 8) * 17) % 256));
  video.write('ftyp', 4, 'latin1');
  return video;
}

const VIDEO = mp4();
const ACCOUNT_FIELDS: Record<string, string> = {
  youtube: 'accountIds',
  linkedin: 'linkedinAccountIds',
  bluesky: 'did',
  mastodon: 'mastodonAccountIds',
  telegram: 'telegramAccountIds',
  tumblr: 'tumblrAccountIds',
  pinterest: 'pinterestAccountIds',
};
const VIDEO_PROVIDERS: SocialProvider[] = ['youtube', 'linkedin', 'bluesky', 'mastodon', 'telegram', 'tumblr', 'pinterest'];

let sent: Buffer[] = [];
let wholeReads: number[] = [];

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function youtubeOrLinkedin(url: string, headers: Headers): Response | null {
  if (url.includes('/upload/youtube/v3/videos')) return new Response(null, { status: 200, headers: { Location: 'https://yt.example/session' } });
  if (url === 'https://yt.example/session') {
    const [, last, total] = /bytes \d+-(\d+)\/(\d+)/.exec(headers.get('content-range') ?? '') ?? [];
    return Number(last) + 1 < Number(total) ? new Response(null, { status: 308, headers: { Range: `bytes=0-${last}` } }) : json({ id: 'v' });
  }
  if (url.includes('/rest/videos') && url.includes('initializeUpload')) {
    const uploadInstructions = [];
    for (let first = 0; first < VIDEO_BYTES; first += LINKEDIN_PART_BYTES) {
      uploadInstructions.push({ uploadUrl: `https://li.example/${first}`, firstByte: first, lastByte: Math.min(first + LINKEDIN_PART_BYTES, VIDEO_BYTES) - 1 });
    }
    return json({ value: { video: 'urn:li:video:1', uploadToken: '', uploadInstructions } });
  }
  if (url.startsWith('https://li.example/')) return new Response(null, { status: 200, headers: { ETag: 'e' } });
  if (new URL(url).hostname === 'api.linkedin.com') return json({ id: 'urn:li:share:1' }, 201, { 'x-restli-id': 'urn:li:share:1' });
  return null;
}

function otherNetworks(url: string): Response {
  if (url.includes('getServiceAuth')) return json({ token: 't' });
  if (url.includes('uploadVideo')) return json({ jobId: 'j' });
  if (url.includes('getJobStatus')) return json({ jobStatus: { state: 'JOB_STATE_COMPLETED', blob: { ref: 'b' } } });
  if (url.includes('createRecord')) return json({ uri: 'at://x/y/z', cid: 'c' });
  if (new URL(url).hostname === 'api.telegram.org') return json({ ok: true, result: { message_id: 1, chat: { id: 1 } } });
  if (new URL(url).hostname === 'api.tumblr.com') return json({ meta: { status: 201 }, response: { id: '7', id_string: '7' } }, 201);
  if (url.includes('/api/v2/instance')) {
    return json({
      domain: 'social.example',
      version: '4.3.0',
      configuration: {
        statuses: { max_characters: 500, characters_reserved_per_url: 23, max_media_attachments: 4 },
        media_attachments: { supported_mime_types: ['video/mp4'], image_size_limit: MB, video_size_limit: 200 * MB },
      },
    });
  }
  if (url === 'https://api.pinterest.com/v5/media') {
    return json({ media_id: 'm-1', upload_url: 'https://s3.example/upload', upload_parameters: { key: 'k-1', policy: 'pol' } });
  }
  if (url === 'https://s3.example/upload') return new Response(null, { status: 204 });
  if (url.includes('/v5/media/')) return json({ media_id: 'm-1', status: 'succeeded' });
  if (url === 'https://api.pinterest.com/v5/pins') return json({ id: 'pin-1' });
  if (url.includes('/api/v2/media')) return json({ id: 'm', url: 'https://social.example/m' });
  if (url.includes('/api/v1/statuses')) return json({ id: 's', url: 'https://social.example/s', uri: 'https://social.example/s' });
  throw new Error(`unexpected request ${url}`);
}

async function answer(url: string, headers: Headers, body: BodyInit | null): Promise<Response> {
  if (body !== null) sent.push(Buffer.from(await new Response(body).arrayBuffer()));
  return youtubeOrLinkedin(url, headers) ?? otherNetworks(url);
}

function form(provider: SocialProvider, file: File): FormData {
  const data = new FormData();
  const fields = {
    title: 'My video', description: 'My description', caption: 'My caption', tags: 'one', privacyStatus: 'public', publishKey: 'slot-1',
  };
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  if (provider === 'pinterest') data.append('boardId', 'board-1');
  data.append(provider === 'mastodon' ? 'file' : 'video', file);
  data.append(ACCOUNT_FIELDS[provider], provider === 'mastodon' ? 'social.example:1' : 'account-1');
  return data;
}

beforeEach(() => {
  sent = [];
  wholeReads = [];
  for (const name of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) vi.stubEnv(name, 'test');
  vi.stubEnv('GOOGLE_REDIRECT_URI', 'https://app.example/callback');
  const stored = {
    tokens: { access_token: 'token-1', refresh_token: 'refresh-1', handle: 'alice', expiry_date: Date.now() + 3_600_000 },
    account: {
      id: 'row-1',
      providerAccountId: 'account-1',
      accountMetadata: { username: 'alice', instance: 'social.example', blogIdentifier: 'alpha', blogName: 'alpha' },
    },
  };
  vi.mocked(getSocialAccountTokens).mockResolvedValue(stored as never);
  vi.mocked(getFreshSocialAccountTokens).mockResolvedValue(stored as never);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) =>
    answer(String(input), new Headers(init.headers), init.body ?? null));
  vi.mocked(requestPinned).mockImplementation(async (url, _addresses, options) =>
    answer(url, new Headers(options.headers), (options.body ?? null) as BodyInit | null));
  const readBlob = Blob.prototype.arrayBuffer;
  vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(function read(this: Blob) {
    wholeReads.push(this.size);
    return readBlob.call(this);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('publishing a video', () => {
  it.each(VIDEO_PROVIDERS)('%s sends every byte without a second copy of the file in memory', async (provider) => {
    const file = new File([VIDEO], 'clip.mp4', { type: 'video/mp4' });
    const response = await PUBLISH_HANDLERS[provider](form(provider, file), 'user-1', 'log-1', 0);
    expect(response.results).toEqual([expect.objectContaining({ success: true })]);
    expect(Buffer.concat(sent).includes(VIDEO)).toBe(true);
    expect(Math.max(0, ...wholeReads)).toBeLessThan(VIDEO_BYTES);
  });
});
