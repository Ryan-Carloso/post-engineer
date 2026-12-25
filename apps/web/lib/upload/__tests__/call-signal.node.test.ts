import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockLogin = vi.hoisted(() => vi.fn());

vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/account-needs-reconnect', () => ({ markAccountNeedsReconnect: vi.fn(async () => undefined) }));
vi.mock('@/lib/owner-alert-mail', () => ({ notifyAccountBreak: vi.fn(async () => undefined) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn(), touchSocialAccount: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })),
}));
vi.mock('@/lib/upload/publish-media', () => ({
  uploadPublishMedia: vi.fn(async () => 'https://s.example/signed.mp4'),
  presignPublishMedia: vi.fn(async () => 'https://s.example/archive.mp4'),
  cleanupPublishMedia: vi.fn(async () => 0),
  PUBLISH_MEDIA_URL_TTL_SECONDS: 3600,
}));
vi.mock('@/lib/videos/upload-storage', () => ({
  signStoredObjectReadUrl: vi.fn(async () => 'https://s.example/direct.mp4'),
}));
vi.mock('@/lib/pinterest-tokens', () => ({ getValidPinterestAccessToken: vi.fn(async () => 'at-1') }));
vi.mock('@/lib/fanvue-tokens', () => ({ getValidFanvueAccessToken: vi.fn(async () => 'at-1') }));
vi.mock('@/lib/fanvue-media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/fanvue-media')>()),
  uploadVideoToFanvueVault: vi.fn(async () => 'media-1'),
  fetchFanvueMedia: vi.fn(async () => ({ status: 'ready' })),
}));
vi.mock('@atproto/api', () => ({ AtpAgent: class { login = mockLogin; } }));

vi.mock('@/lib/facebook', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/facebook')>()),
  publishFacebookMedia: vi.fn(),
}));
vi.mock('@/lib/telegram', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/telegram')>()),
  publishToTelegram: vi.fn(),
}));
vi.mock('@/lib/pinterest', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/pinterest')>()),
  publishPinterestImage: vi.fn(),
  publishPinterestVideo: vi.fn(),
}));
vi.mock('@/lib/rumble', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rumble')>()),
  uploadRumbleVideo: vi.fn(),
}));
vi.mock('@/lib/threespeak', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/threespeak')>()),
  publishThreespeakUploadedVideo: vi.fn(),
}));
vi.mock('@/lib/fanvue-posts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/fanvue-posts')>()),
  createFanvuePost: vi.fn(),
}));
vi.mock('@/lib/linkedin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/linkedin')>()),
  uploadLinkedInImage: vi.fn(),
  createLinkedInMemberPost: vi.fn(),
  createLinkedInOrganizationPost: vi.fn(),
}));

import { createFanvuePost } from '@/lib/fanvue-posts';
import { publishFacebookMedia } from '@/lib/facebook';
import { callSignalFetch, withCallSignal } from '@/lib/call-signal';
import { createLinkedInMemberPost, uploadLinkedInImage } from '@/lib/linkedin';
import { publishPinterestImage } from '@/lib/pinterest';
import { uploadRumbleVideo } from '@/lib/rumble';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { publishToTelegram } from '@/lib/telegram';
import { publishThreespeakUploadedVideo } from '@/lib/threespeak';
import { handleBlueskyUpload } from '@/lib/upload/bluesky-handler';
import { handleFacebookUpload } from '@/lib/upload/facebook-handler';
import { handleFanvueUpload } from '@/lib/upload/fanvue-handler';
import { handleLinkedinUpload } from '@/lib/upload/linkedin-handler';
import { handlePinterestUpload } from '@/lib/upload/pinterest-handler';
import { handleRumbleUpload } from '@/lib/upload/rumble-handler';
import { handleTelegramUpload } from '@/lib/upload/telegram-handler';
import { handleThreespeakUpload } from '@/lib/upload/threespeak-handler';

const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);

function shotSignal(): { signal: AbortSignal; abort: () => void } {
  const controller = new AbortController();
  return { signal: controller.signal, abort: () => controller.abort() };
}

function requestSignals(fetchMock: ReturnType<typeof vi.fn>): AbortSignal[] {
  return fetchMock.mock.calls.map(([, init]) => (init as RequestInit | undefined)?.signal).filter(isSignal);
}

function isSignal(value: unknown): value is AbortSignal {
  return value instanceof AbortSignal;
}

function abortsWith(signals: AbortSignal[], abort: () => void): void {
  expect(signals.length).toBeGreaterThan(0);
  abort();
  for (const signal of signals) expect(signal.aborted).toBe(true);
}

function expectForwarded(mock: { mock: { calls: unknown[][] } }, signal: AbortSignal): void {
  expect(mock.mock.calls[0]?.[0]).toMatchObject({ signal });
}

function file(name: string, type: string, bytes: Uint8Array<ArrayBuffer>): File {
  return new File([bytes], name, { type });
}

function facebookForm(publishAt: string | null): FormData {
  const fd = new FormData();
  fd.append('video', file('clip.mp4', 'video/mp4', MP4));
  fd.append('caption', 'my post');
  fd.append('facebookAccountIds', '111');
  if (publishAt !== null) fd.append('publishAt', publishAt);
  return fd;
}

function fanvueForm(): FormData {
  const fd = new FormData();
  fd.append('video', file('clip.mp4', 'video/mp4', MP4));
  fd.append('title', 'My post');
  fd.append('description', 'The description');
  fd.append('fanvueAccountIds', 'fan-9');
  return fd;
}

function telegramForm(): FormData {
  const fd = new FormData();
  fd.append('video', file('clip.mp4', 'video/mp4', MP4));
  fd.append('caption', 'hello');
  fd.append('telegramAccountIds', '-1001');
  return fd;
}

function pinterestForm(): FormData {
  const fd = new FormData();
  fd.append('video', file('photo.png', 'image/png', PNG));
  fd.append('title', 'My pin');
  fd.append('description', 'The description');
  fd.append('boardId', 'board-1');
  fd.append('pinterestAccountIds', 'user-9');
  return fd;
}

function rumbleForm(): FormData {
  const fd = new FormData();
  fd.append('video', file('clip.mp4', 'video/mp4', MP4));
  fd.append('title', 'My video');
  fd.append('description', 'The description');
  fd.append('rumbleAccountIds', 'chan-1');
  return fd;
}

function threespeakForm(): FormData {
  const fd = new FormData();
  fd.append('video', file('clip.mp4', 'video/mp4', MP4));
  fd.append('caption', 'My video');
  fd.append('threespeakAccountIds', 'sp-1');
  return fd;
}

function linkedinForm(): FormData {
  const fd = new FormData();
  fd.append('video', file('photo.png', 'image/png', PNG));
  fd.append('caption', 'My post');
  fd.append('linkedinAccountIds', 'li-1');
  return fd;
}

function blueskyForm(): FormData {
  const fd = new FormData();
  fd.append('video', file('photo.png', 'image/png', PNG));
  fd.append('caption', 'meu vídeo');
  fd.append('did', 'did:plc:abc');
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSocialAccountTokens).mockResolvedValue({
    tokens: { access_token: 'tok-1', handle: 'eu.bsky.social' },
    account: { accountMetadata: { username: 'news' } } as never,
  });
  vi.mocked(publishFacebookMedia).mockResolvedValue({ postId: 'p1', permalink: null, aiLabelApplied: false });
  vi.mocked(publishToTelegram).mockResolvedValue({ messageId: 9, chatId: '-1001' });
  vi.mocked(publishPinterestImage).mockResolvedValue({ pinId: '1', permalink: 'https://p/pin/1/' });
  vi.mocked(uploadRumbleVideo).mockResolvedValue({ videoId: 'v1', url: null });
  vi.mocked(publishThreespeakUploadedVideo).mockResolvedValue({ videoId: 'v1', permalink: 'https://3speak.tv/watch?v=alice/v1' });
  vi.mocked(createFanvuePost).mockResolvedValue({ postId: 'post-1' });
  vi.mocked(uploadLinkedInImage).mockResolvedValue('urn:li:image:1');
  vi.mocked(createLinkedInMemberPost).mockResolvedValue('urn:li:share:1');
  mockLogin.mockResolvedValue({
    success: true,
    data: {
      did: 'did:plc:abc',
      handle: 'eu.bsky.social',
      accessJwt: 'jwt-1',
      emailConfirmed: true,
      didDoc: { service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataStore', serviceEndpoint: 'https://pds.example' }] },
    },
  });
});

describe('withCallSignal', () => {
  it('combines the call signal with the per-request timeout', () => {
    const call = new AbortController();
    const combined = withCallSignal(call.signal, 60_000);
    expect(combined.aborted).toBe(false);
    call.abort();
    expect(combined.aborted).toBe(true);
  });

  it('keeps the per-request timeout when no call signal is given', () => {
    expect(withCallSignal(undefined, 60_000).aborted).toBe(false);
  });

  it('callSignalFetch keeps both the call signal and the request signal', () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const call = new AbortController();
    const own = new AbortController();
    const request = callSignalFetch(call.signal);
    void request('https://example.test/one', {});
    void request('https://example.test/two', { signal: own.signal });
    const [first, second] = requestSignals(fetchMock);
    call.abort();
    expect(first?.aborted).toBe(true);
    expect(second?.aborted).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe('every provider handler hands the invocation deadline to its network call', () => {
  it('Facebook', async () => {
    const { signal } = shotSignal();
    await handleFacebookUpload(facebookForm(null), 'user-1', signal);
    expectForwarded(vi.mocked(publishFacebookMedia), signal);
  });

  it('Facebook schedules with the deadline on the request', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ id: '1_2' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { signal, abort } = shotSignal();
    const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await handleFacebookUpload(facebookForm(soon), 'user-1', signal);
    abortsWith(requestSignals(fetchMock), abort);
    vi.unstubAllGlobals();
  });

  it('Telegram', async () => {
    const { signal } = shotSignal();
    await handleTelegramUpload(telegramForm(), 'user-1', signal);
    expectForwarded(vi.mocked(publishToTelegram), signal);
  });

  it('Pinterest', async () => {
    const { signal } = shotSignal();
    await handlePinterestUpload(pinterestForm(), 'user-1', signal);
    expectForwarded(vi.mocked(publishPinterestImage), signal);
  });

  it('Rumble', async () => {
    const { signal } = shotSignal();
    await handleRumbleUpload(rumbleForm(), 'user-1', signal);
    expectForwarded(vi.mocked(uploadRumbleVideo), signal);
  });

  it('3Speak', async () => {
    vi.stubEnv('THREESPEAK_EMBED_API_KEY', 'sk_test-key');
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = String((init as RequestInit | undefined)?.method ?? 'GET');
      if (url.endsWith('/uploads/token')) {
        return new Response(
          JSON.stringify({
            token: 'upload-token-1',
            upload_url: 'https://embed.test/uploads',
            permlink: 'abc12345',
            embed_url: 'https://play.3speak.tv/embed?v=alice/abc12345',
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      if (method === 'POST') {
        return new Response(null, { status: 201, headers: { Location: 'https://embed.test/uploads/up-1' } });
      }
      return new Response(null, { status: 204, headers: { 'Upload-Offset': String(MP4.length) } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { signal, abort } = shotSignal();
    const result = await handleThreespeakUpload(threespeakForm(), 'user-1', signal);
    expect(result.success).toBe(true);
    abortsWith(requestSignals(fetchMock), abort);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('Fanvue', async () => {
    const { signal } = shotSignal();
    await handleFanvueUpload(fanvueForm(), 'user-1', signal);
    expectForwarded(vi.mocked(createFanvuePost), signal);
  });

  it('LinkedIn', async () => {
    const { signal } = shotSignal();
    await handleLinkedinUpload(linkedinForm(), 'user-1', signal);
    expect(vi.mocked(uploadLinkedInImage).mock.calls[0]?.[3]).toBe(signal);
    expect(vi.mocked(createLinkedInMemberPost).mock.calls[0]?.[4]).toBe(signal);
  });

  it('Bluesky', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('uploadBlob')) {
        return new Response(JSON.stringify({ blob: { $type: 'blob', ref: { $link: 'bafk' }, mimeType: 'image/png', size: 9 } }), { status: 200 });
      }
      return new Response(JSON.stringify({ uri: 'at://did:plc:abc/app.bsky.feed.post/1', cid: 'cid-1' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { signal, abort } = shotSignal();
    const result = await handleBlueskyUpload(blueskyForm(), 'user-1', signal);
    expect(result.success).toBe(true);
    abortsWith(requestSignals(fetchMock), abort);
    vi.unstubAllGlobals();
  });
});
