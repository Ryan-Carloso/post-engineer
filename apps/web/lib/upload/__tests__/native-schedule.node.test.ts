import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({ getSocialAccountTokens: vi.fn(), touchSocialAccount: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })) }));
vi.mock('@/lib/upload/publish-media', () => ({
  uploadPublishMedia: vi.fn(async () => 'https://s.example/signed.mp4'),
  presignPublishMedia: vi.fn(async () => 'https://s.example/archive.mp4'),
  cleanupPublishMedia: vi.fn(async () => 0),
  PUBLISH_MEDIA_URL_TTL_SECONDS: 3600,
}));
vi.mock('@/lib/videos/upload-storage', () => ({
  signStoredObjectReadUrl: vi.fn(async () => 'https://s.example/direct.mp4'),
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/fanvue-tokens', () => ({ getValidFanvueAccessToken: vi.fn(async () => 'at-1') }));
vi.mock('@/lib/fanvue-media', () => ({
  fetchFanvueMedia: vi.fn(async () => ({ status: 'ready', errorReason: null })),
  uploadVideoToFanvueVault: vi.fn(async () => 'media-1'),
  waitForFanvueMediaReady: vi.fn(async () => ({ status: 'ready', errorReason: null })),
}));
vi.mock('@/lib/fanvue-posts', () => ({ createFanvuePost: vi.fn(), FANVUE_POST_TEXT_MAX_LENGTH: 5000 }));
vi.mock('@/lib/facebook', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/facebook')>()),
  publishFacebookMedia: vi.fn(),
}));

import { createFanvuePost } from '@/lib/fanvue-posts';
import { publishFacebookMedia } from '@/lib/facebook';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { handleFacebookUpload } from '@/lib/upload/facebook-handler';
import { handleFanvueUpload } from '@/lib/upload/fanvue-handler';
import { readYoutubeForm } from '@/lib/upload/youtube-form';

const MP4_BYTES = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
const DAY_MS = 24 * 60 * 60 * 1000;
const PUBLISH_AT = new Date(Date.now() + 3 * DAY_MS);

function facebookForm(publishAt: string | null): FormData {
  const fd = new FormData();
  fd.append('video', new File([MP4_BYTES], 'clip.mp4', { type: 'video/mp4' }));
  fd.append('caption', 'my post');
  fd.append('facebookAccountIds', '111');
  if (publishAt !== null) fd.append('publishAt', publishAt);
  return fd;
}

function fanvueForm(publishAt: string | null): FormData {
  const fd = new FormData();
  fd.append('video', new File([MP4_BYTES], 'clip.mp4', { type: 'video/mp4' }));
  fd.append('title', 'My post');
  fd.append('description', 'The description');
  fd.append('fanvueAccountIds', 'fan-9');
  if (publishAt !== null) fd.append('publishAt', publishAt);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSocialAccountTokens).mockResolvedValue({ tokens: { access_token: 'page-tok' }, account: { id: 'row-1', tokenExpiresAt: null } } as never);
  vi.mocked(publishFacebookMedia).mockResolvedValue({
    postId: 'vid-1',
    permalink: 'https://www.facebook.com/111/videos/vid-1/',
    aiLabelApplied: false,
  });
  vi.mocked(createFanvuePost).mockResolvedValue({ postId: 'post-1' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the Facebook handler and a scheduled publish time', () => {
  it('creates the video unpublished with the scheduled time on the video edge', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ id: '1_2' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await handleFacebookUpload(facebookForm(PUBLISH_AT.toISOString()), 'user-1');

    expect(result.results[0]).toMatchObject({ accountId: '111', success: true, postId: '1_2' });
    expect(publishFacebookMedia).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://graph-video.facebook.com/v23.0/111/videos');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer page-tok');
    const body = new URLSearchParams(String(init?.body));
    expect(body.get('published')).toBe('false');
    expect(body.get('scheduled_publish_time')).toBe(String(Math.floor(PUBLISH_AT.getTime() / 1000)));
    expect(body.get('file_url')).toBe('https://s.example/signed.mp4');
    expect(body.get('description')).toBe('my post');
  });

  it('rejects a publish time that is not an ISO date before touching the network', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const result = await handleFacebookUpload(facebookForm('tomorrow'), 'user-1');

    expect(result).toMatchObject({ success: false, results: [{ errorCode: 'content_rejected' }] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails the account when the publish time is inside Facebook’s 10 minute lead', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const result = await handleFacebookUpload(facebookForm(new Date(Date.now() + 60_000).toISOString()), 'user-1');

    expect(result.success).toBe(false);
    expect(result.results[0]?.error).toContain('10 minutes');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('publishes at once when no publish time is given', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    await handleFacebookUpload(facebookForm(null), 'user-1');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(publishFacebookMedia).toHaveBeenCalledTimes(1);
  });
});

describe('the Fanvue handler and a scheduled publish time', () => {
  it('asks Fanvue to hold the post until the publish time', async () => {
    const result = await handleFanvueUpload(fanvueForm(PUBLISH_AT.toISOString()), 'user-1');

    expect(result.results[0]).toMatchObject({ accountId: 'fan-9', success: true, postId: 'post-1' });
    expect(vi.mocked(createFanvuePost).mock.calls[0]?.[0]).toMatchObject({
      text: 'My post\n\nThe description',
      publishAt: PUBLISH_AT.toISOString(),
    });
  });

  it('refuses a publish time outside the window Fanvue accepts', async () => {
    const tooSoon = new Date(Date.now() + 60_000).toISOString();
    const result = await handleFanvueUpload(fanvueForm(tooSoon), 'user-1');

    expect(result.success).toBe(false);
    expect(result.results[0]?.error).toContain('10 minutes ahead');
    expect(createFanvuePost).not.toHaveBeenCalled();
  });
});

describe('the YouTube form and a scheduled publish time', () => {
  function youtubeForm(publishAt: string | null): FormData {
    const fd = new FormData();
    fd.append('video', new File([MP4_BYTES], 'clip.mp4', { type: 'video/mp4' }));
    fd.append('accountIds', 'yt-1');
    fd.append('title', 'Title');
    fd.append('description', 'Copy');
    fd.append('tags', 'one,two');
    fd.append('privacyStatus', 'public');
    if (publishAt !== null) fd.append('publishAt', publishAt);
    return fd;
  }

  it('normalises the publish time it is given', async () => {
    const form = await readYoutubeForm(youtubeForm(PUBLISH_AT.toISOString()));
    expect(form.publishAt).toBe(PUBLISH_AT.toISOString());
  });

  it('leaves the publish time unset for a post the alarm publishes', async () => {
    const form = await readYoutubeForm(youtubeForm(null));
    expect(form.publishAt).toBeUndefined();
  });

  it('refuses a publish time that is not a date', async () => {
    await expect(readYoutubeForm(youtubeForm('soon'))).rejects.toThrow('publishAt must be an ISO date');
  });
});
