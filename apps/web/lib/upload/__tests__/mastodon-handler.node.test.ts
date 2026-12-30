import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/social-accounts', () => ({
  getSocialAccountTokens: vi.fn(),
  touchSocialAccount: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service-client' })),
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/account-needs-reconnect', () => ({
  markAccountNeedsReconnect: vi.fn(async () => undefined),
}));
vi.mock('@/lib/owner-alert-mail', () => ({
  notifyAccountBreak: vi.fn(async () => undefined),
}));
vi.mock('@/lib/mastodon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/mastodon')>();
  return {
    ...actual,
    fetchMastodonInstance: vi.fn(),
    uploadMastodonMedia: vi.fn(),
    createMastodonStatus: vi.fn(),
  };
});

import { trackApiEvent } from '@/lib/analytics';
import { markAccountNeedsReconnect } from '@/lib/account-needs-reconnect';
import {
  MastodonError,
  createMastodonStatus,
  fetchMastodonInstance,
  mastodonIdempotencyKey,
  uploadMastodonMedia,
  type MastodonInstanceInfo,
  type MastodonLimits,
} from '@/lib/mastodon';
import { defaultMastodonLimits } from '@/lib/mastodon-text';
import { handleMastodonUpload } from '@/lib/upload/mastodon-handler';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const MP4_BYTES = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

function instance(host: string, limits: Partial<MastodonLimits> = {}): MastodonInstanceInfo {
  return {
    host,
    title: host,
    version: '4.3.0',
    limits: { ...defaultMastodonLimits(), ...limits },
  };
}

function form(options: {
  caption?: string | null;
  file?: File | null;
  publishKey?: string | null;
  ids?: string[];
} = {}): FormData {
  const fd = new FormData();
  for (const id of options.ids ?? ['mastodon.example:42']) fd.append('mastodonAccountIds', id);
  const caption = options.caption === undefined ? 'Hello Mastodon' : options.caption;
  if (caption !== null) fd.append('caption', caption);
  const key = options.publishKey === undefined ? 'slot-1' : options.publishKey;
  if (key !== null) fd.append('publishKey', key);
  const file = options.file === undefined ? new File([PNG_BYTES], 'image.png', { type: 'image/png' }) : options.file;
  if (file !== null) fd.append('file', file);
  return fd;
}

function storedAccount(instanceHost: string, token: string) {
  return {
    tokens: { access_token: token },
    account: { accountMetadata: { instance: instanceHost } },
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSocialAccountTokens).mockResolvedValue(storedAccount('mastodon.example', 'tok-1'));
  vi.mocked(fetchMastodonInstance).mockResolvedValue(instance('mastodon.example'));
  vi.mocked(uploadMastodonMedia).mockResolvedValue({ id: 'media-1' });
  vi.mocked(createMastodonStatus).mockResolvedValue({
    id: 'status-1',
    url: 'https://mastodon.example/@alice/status-1',
    uri: 'tag:mastodon.example,2026:status-1',
  });
});

describe('handleMastodonUpload form validation', () => {
  it.each([
    ['no account', { ids: [] }, 'At least one Mastodon account ID is required'],
    ['missing caption', { caption: null }, 'Caption is required'],
    ['blank caption', { caption: '   ' }, 'Caption is required'],
    ['missing publish key', { publishKey: null }, 'publishKey is required'],
    ['blank publish key', { publishKey: '  ' }, 'publishKey is required'],
    ['missing file', { file: null }, 'file is required'],
    ['empty file', { file: new File([], 'empty.png', { type: 'image/png' }) }, 'The media file is empty'],
    ['non-media bytes', { file: new File(['not media'], 'fake.png', { type: 'image/png' }) }, 'MP4 or MOV'],
  ])('rejects %s before calling any account', async (_name, options, message) => {
    const result = await handleMastodonUpload(form(options), 'user-1');
    expect(result.success).toBe(false);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({ accountId: '', success: false, errorCode: 'content_rejected' });
    expect(result.results[0].error).toContain(message);
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
    expect(fetchMastodonInstance).not.toHaveBeenCalled();
    expect(uploadMastodonMedia).not.toHaveBeenCalled();
  });
});

describe('handleMastodonUpload publishing', () => {
  it('uploads one media file and publishes a public status for each account with a deterministic idempotency key', async () => {
    const result = await handleMastodonUpload(form({ caption: '  Hello Mastodon  ' }), 'user-1');
    const key = mastodonIdempotencyKey('slot-1', 'mastodon.example:42');
    expect(result).toEqual({
      success: true,
      results: [
        {
          accountId: 'mastodon.example:42',
          success: true,
          postId: 'status-1',
          mediaId: 'media-1',
          permalink: 'https://mastodon.example/@alice/status-1',
          idempotencyKey: key,
        },
      ],
    });
    expect(getSocialAccountTokens).toHaveBeenCalledWith(
      expect.anything(),
      'user-1',
      'mastodon',
      'mastodon.example:42',
    );
    expect(uploadMastodonMedia).toHaveBeenCalledWith({
      host: 'mastodon.example',
      accessToken: 'tok-1',
      bytes: expect.any(File),
      filename: 'image.png',
      contentType: 'image/png',
    });
    expect(createMastodonStatus).toHaveBeenCalledWith({
      host: 'mastodon.example',
      accessToken: 'tok-1',
      status: 'Hello Mastodon',
      mediaIds: ['media-1'],
      idempotencyKey: key,
    });
    expect(touchSocialAccount).toHaveBeenCalledWith(expect.anything(), 'user-1', 'mastodon', 'mastodon.example:42');
  });

  it('uploads every carousel image and publishes one status with all media ids', async () => {
    vi.mocked(uploadMastodonMedia)
      .mockResolvedValueOnce({ id: 'media-1' })
      .mockResolvedValueOnce({ id: 'media-2' });
    const fd = form();
    fd.append('file', new File([PNG_BYTES], 'second.png', { type: 'image/png' }));
    const result = await handleMastodonUpload(fd, 'user-1');
    expect(result.success).toBe(true);
    expect(uploadMastodonMedia).toHaveBeenCalledTimes(2);
    expect(createMastodonStatus).toHaveBeenCalledWith(
      expect.objectContaining({ mediaIds: ['media-1', 'media-2'] }),
    );
    expect(result.results[0]).toMatchObject({ mediaId: 'media-1', postId: 'status-1' });
  });

  it('truncates a carousel to the mastodon cap of four images', async () => {
    vi.mocked(uploadMastodonMedia).mockImplementation(async () => ({ id: `media-${vi.mocked(uploadMastodonMedia).mock.calls.length}` }));
    const fd = form();
    for (let index = 0; index < 5; index += 1) {
      fd.append('file', new File([PNG_BYTES], `extra-${index}.png`, { type: 'image/png' }));
    }
    const result = await handleMastodonUpload(fd, 'user-1');
    expect(result.success).toBe(true);
    expect(uploadMastodonMedia).toHaveBeenCalledTimes(4);
    expect(createMastodonStatus).toHaveBeenCalledWith(
      expect.objectContaining({ mediaIds: ['media-1', 'media-2', 'media-3', 'media-4'] }),
    );
  });

  it('sniffs the real media type and falls back to a generated filename', async () => {
    const result = await handleMastodonUpload(
      form({ file: new File([MP4_BYTES], '', { type: 'video/quicktime' }), ids: ['mastodon.example:42'] }),
      'user-1',
    );
    expect(result.success).toBe(true);
    expect(uploadMastodonMedia).toHaveBeenCalledWith(
      expect.objectContaining({ filename: 'media.mov', contentType: 'video/quicktime' }),
    );
  });

  it('uses the status uri when Mastodon returns no url', async () => {
    vi.mocked(createMastodonStatus).mockResolvedValueOnce({
      id: 'status-2',
      url: null,
      uri: 'tag:status-2',
    });
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result.results[0]).toMatchObject({ success: true, postId: 'status-2', permalink: 'tag:status-2' });
  });

  it('omits the permalink when Mastodon returns neither url nor uri', async () => {
    vi.mocked(createMastodonStatus).mockResolvedValueOnce({ id: 'status-3', url: null, uri: null });
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result.results[0]).toMatchObject({ success: true, postId: 'status-3' });
    expect(result.results[0]).not.toHaveProperty('permalink');
  });

  it('supports multiple accounts across instances while caching the instance document per host', async () => {
    const accounts: Record<string, ReturnType<typeof storedAccount>> = {
      'a.example:1': storedAccount('a.example', 'tok-a1'),
      'a.example:2': storedAccount('a.example', 'tok-a2'),
      'b.example:1': storedAccount('b.example', 'tok-b1'),
    };
    vi.mocked(getSocialAccountTokens).mockImplementation(async (_supabase, _userId, _provider, accountId) =>
      accounts[accountId],
    );
    vi.mocked(fetchMastodonInstance).mockImplementation(async (host) => instance(host));
    let counter = 0;
    vi.mocked(uploadMastodonMedia).mockImplementation(async () => {
      counter += 1;
      return { id: `media-${counter}` };
    });
    vi.mocked(createMastodonStatus).mockImplementation(async (input) => ({
      id: `status-${counter}`,
      url: `https://${input.host}/@user/${counter}`,
      uri: null,
    }));

    const result = await handleMastodonUpload(
      form({ ids: ['a.example:1', 'a.example:2', 'b.example:1'] }),
      'user-1',
    );

    expect(result.success).toBe(true);
    expect(result.results).toHaveLength(3);
    expect(fetchMastodonInstance).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetchMastodonInstance).mock.calls.map((call) => call[0])).toEqual([
      'a.example',
      'b.example',
    ]);
    const keys = result.results.map((item) => item.idempotencyKey);
    expect(new Set(keys).size).toBe(3);
    expect(keys[0]).toBe(mastodonIdempotencyKey('slot-1', 'a.example:1'));
    expect(keys[1]).toBe(mastodonIdempotencyKey('slot-1', 'a.example:2'));
    expect(keys[2]).toBe(mastodonIdempotencyKey('slot-1', 'b.example:1'));
    expect(touchSocialAccount).toHaveBeenCalledTimes(3);
  });

  it('publishes multiple accounts concurrently while preserving result order', async () => {
    const accounts: Record<string, ReturnType<typeof storedAccount>> = {
      'a.example:1': storedAccount('a.example', 'tok-a'),
      'b.example:1': storedAccount('b.example', 'tok-b'),
    };
    vi.mocked(getSocialAccountTokens).mockImplementation(async (_supabase, _userId, _provider, accountId) =>
      accounts[accountId],
    );
    vi.mocked(fetchMastodonInstance).mockImplementation(async (host) => instance(host));
    let releaseA: () => void = () => undefined;
    let releaseB: () => void = () => undefined;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const gateB = new Promise<void>((resolve) => {
      releaseB = resolve;
    });
    vi.mocked(uploadMastodonMedia).mockImplementation(async (input) => {
      if (input.host === 'a.example') await gateA;
      else await gateB;
      return { id: `media-${input.host}` };
    });
    vi.mocked(createMastodonStatus).mockImplementation(async (input) => ({
      id: `status-${input.host}`,
      url: null,
      uri: null,
    }));

    const pending = handleMastodonUpload(form({ ids: ['a.example:1', 'b.example:1'] }), 'user-1');
    await vi.waitFor(() => expect(uploadMastodonMedia).toHaveBeenCalledTimes(2));
    releaseB();
    await vi.waitFor(() => expect(createMastodonStatus).toHaveBeenCalledTimes(1));
    releaseA();
    const result = await pending;

    expect(result.success).toBe(true);
    expect(result.results.map((item) => item.accountId)).toEqual(['a.example:1', 'b.example:1']);
    expect(result.results.map((item) => item.postId)).toEqual(['status-a.example', 'status-b.example']);
  });

  it('forwards the abort signal to Mastodon calls when provided', async () => {
    const controller = new AbortController();
    const result = await handleMastodonUpload(form(), 'user-1', controller.signal);
    expect(result.success).toBe(true);
    expect(fetchMastodonInstance).toHaveBeenCalledWith('mastodon.example', { signal: controller.signal });
    expect(uploadMastodonMedia).toHaveBeenCalledWith(expect.any(Object), { signal: controller.signal });
    expect(createMastodonStatus).toHaveBeenCalledWith(expect.any(Object), { signal: controller.signal });
  });

  it('rejects before touching accounts when the caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('client cancelled'));
    await expect(handleMastodonUpload(form(), 'user-1', controller.signal)).rejects.toThrow('client cancelled');
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
    expect(uploadMastodonMedia).not.toHaveBeenCalled();
    expect(createMastodonStatus).not.toHaveBeenCalled();
  });

  it('propagates an abort mid-publish instead of classifying it as an account failure', async () => {
    const controller = new AbortController();
    vi.mocked(uploadMastodonMedia).mockImplementationOnce(async () => {
      controller.abort(new Error('client cancelled'));
      throw new Error('socket closed');
    });
    await expect(handleMastodonUpload(form(), 'user-1', controller.signal)).rejects.toThrow('client cancelled');
    expect(createMastodonStatus).not.toHaveBeenCalled();
    expect(touchSocialAccount).not.toHaveBeenCalled();
  });

  it('continues with remaining accounts when one account fails', async () => {
    const accounts: Record<string, ReturnType<typeof storedAccount>> = {
      'a.example:1': storedAccount('a.example', 'tok-a1'),
      'b.example:1': storedAccount('b.example', 'tok-b1'),
    };
    vi.mocked(getSocialAccountTokens).mockImplementation(async (_supabase, _userId, _provider, accountId) =>
      accounts[accountId],
    );
    vi.mocked(fetchMastodonInstance).mockImplementation(async (host) => {
      if (host === 'a.example') throw new MastodonError('transient', 'a.example is down', 502);
      return instance(host);
    });
    const result = await handleMastodonUpload(form({ ids: ['a.example:1', 'b.example:1'] }), 'user-1');
    expect(result.success).toBe(true);
    expect(result.results[0]).toMatchObject({
      accountId: 'a.example:1',
      success: false,
      errorCode: 'transient',
      error: 'a.example is down',
      idempotencyKey: mastodonIdempotencyKey('slot-1', 'a.example:1'),
    });
    expect(result.results[1]).toMatchObject({ accountId: 'b.example:1', success: true, postId: 'status-1' });
  });
});

describe('handleMastodonUpload account and instance errors', () => {
  it('reports a missing access token as token_missing and marks reconnect', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValueOnce({
      tokens: {},
      account: { accountMetadata: { instance: 'mastodon.example' } },
    } as never);
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result).toEqual({
      success: false,
      results: [
        {
          accountId: 'mastodon.example:42',
          success: false,
          error: 'Mastodon access token not found',
          errorCode: 'token_missing',
          idempotencyKey: mastodonIdempotencyKey('slot-1', 'mastodon.example:42'),
        },
      ],
    });
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'mastodon', 'mastodon.example:42');
    expect(fetchMastodonInstance).not.toHaveBeenCalled();
  });

  it('reports account metadata without an instance host as token_expired', async () => {
    vi.mocked(getSocialAccountTokens).mockResolvedValueOnce({
      tokens: { access_token: 'tok' },
      account: { accountMetadata: {} },
    } as never);
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'token_expired',
      error: expect.stringContaining('instance host'),
    });
    expect(fetchMastodonInstance).not.toHaveBeenCalled();
  });

  it('rejects text over the live instance character limit without uploading', async () => {
    vi.mocked(fetchMastodonInstance).mockResolvedValueOnce(instance('mastodon.example', { maxCharacters: 10 }));
    const result = await handleMastodonUpload(form({ caption: 'this is longer than ten characters' }), 'user-1');
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'content_rejected',
      error: expect.stringContaining('10-character limit'),
    });
    expect(uploadMastodonMedia).not.toHaveBeenCalled();
    expect(createMastodonStatus).not.toHaveBeenCalled();
  });

  it('counts URLs with the live instance reserved length when checking text', async () => {
    vi.mocked(fetchMastodonInstance).mockResolvedValueOnce(
      instance('mastodon.example', { maxCharacters: 30, charactersReservedPerUrl: 23 }),
    );
    const fits = await handleMastodonUpload(
      form({ caption: 'see https://example.com/a/long/path' }),
      'user-1',
    );
    expect(fits.success).toBe(true);
    vi.mocked(fetchMastodonInstance).mockResolvedValueOnce(
      instance('mastodon.example', { maxCharacters: 30, charactersReservedPerUrl: 23 }),
    );
    const tooLong = await handleMastodonUpload(
      form({ caption: 'see https://example.com/a/long/path plus extra text' }),
      'user-1',
    );
    expect(tooLong.results[0].errorCode).toBe('content_rejected');
  });

  it('rejects media the live instance does not accept before uploading', async () => {
    vi.mocked(fetchMastodonInstance).mockResolvedValueOnce(
      instance('mastodon.example', { supportedMimeTypes: ['image/png'] }),
    );
    const result = await handleMastodonUpload(
      form({ file: new File([JPEG_BYTES], 'photo.jpg', { type: 'image/jpeg' }) }),
      'user-1',
    );
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'content_rejected',
      error: expect.stringContaining('does not accept image/jpeg'),
    });
    expect(uploadMastodonMedia).not.toHaveBeenCalled();
  });

  it('rejects media over the live instance size limit before uploading', async () => {
    vi.mocked(fetchMastodonInstance).mockResolvedValueOnce(
      instance('mastodon.example', { imageSizeLimit: 4 }),
    );
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'content_rejected',
      error: expect.stringContaining('This Mastodon instance accepts image files up to 4 bytes'),
    });
    expect(uploadMastodonMedia).not.toHaveBeenCalled();
  });

  it('maps an unauthorized Mastodon error to token_expired, reports analytics and marks reconnect', async () => {
    vi.mocked(uploadMastodonMedia).mockRejectedValueOnce(
      new MastodonError('unauthorized', 'The Mastodon account credential was rejected. Reconnect the account.', 401),
    );
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result.results[0]).toMatchObject({
      accountId: 'mastodon.example:42',
      success: false,
      errorCode: 'token_expired',
      idempotencyKey: mastodonIdempotencyKey('slot-1', 'mastodon.example:42'),
    });
    expect(trackApiEvent).toHaveBeenCalledWith('publish_account_unauthorized', {
      provider: 'mastodon',
      account_id: 'mastodon.example:42',
      user_id: 'user-1',
      status: 401,
    });
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'mastodon', 'mastodon.example:42');
  });

  it('maps rate limiting to upload_limit with Retry-After and scrubbed detail', async () => {
    vi.mocked(createMastodonStatus).mockRejectedValueOnce(
      new MastodonError('rate_limited', 'The Mastodon instance rate-limited this account. Try again later.', 429, {
        retryAfterSeconds: 45,
        detail: 'slow down Bearer topsecret123',
      }),
    );
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'upload_limit',
      retryAfterSeconds: 45,
      detail: 'slow down Bearer [redacted]',
      idempotencyKey: mastodonIdempotencyKey('slot-1', 'mastodon.example:42'),
    });
    expect(JSON.stringify(result)).not.toContain('topsecret123');
    expect(touchSocialAccount).not.toHaveBeenCalled();
    expect(trackApiEvent).not.toHaveBeenCalled();
  });

  it('maps 422 content rejection to content_rejected and keeps remote text out of error and secrets out of detail', async () => {
    vi.mocked(createMastodonStatus).mockRejectedValueOnce(
      new MastodonError('content_rejected', 'Mastodon rejected this post (422).', 422, {
        detail: 'validation failed token=abc123secret',
      }),
    );
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'content_rejected',
      error: 'Mastodon rejected this post (422).',
      detail: 'validation failed token=[redacted]',
    });
    expect(result.results[0].error).not.toContain('validation failed');
    expect(JSON.stringify(result)).not.toContain('abc123secret');
  });

  it('preserves publish_unknown and its idempotency key after an ambiguous status POST', async () => {
    vi.mocked(createMastodonStatus).mockRejectedValueOnce(
      new MastodonError(
        'publish_unknown',
        'Mastodon did not confirm whether this post was created. Check your Mastodon account before trying again; retrying will reuse the same idempotency key.',
        504,
      ),
    );
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'publish_unknown',
      idempotencyKey: mastodonIdempotencyKey('slot-1', 'mastodon.example:42'),
    });
    expect(result.results[0].error).toContain('same idempotency key');
    expect(touchSocialAccount).not.toHaveBeenCalled();
  });

  it('maps HTML/WAF endpoint errors to endpoint_unavailable with an actionable URL message', async () => {
    vi.mocked(uploadMastodonMedia).mockRejectedValueOnce(
      new MastodonError(
        'endpoint_unavailable',
        'This Mastodon instance did not expose the expected API endpoint (/api/v2/media). Check that the URL is a Mastodon instance and that its API is enabled.',
        404,
      ),
    );
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'endpoint_unavailable',
      error: expect.stringContaining('/api/v2/media'),
    });
    expect(result.results[0].error).not.toContain('<html');
  });

  it('maps unexpected non-Mastodon errors through the shared classifier', async () => {
    vi.mocked(uploadMastodonMedia).mockRejectedValueOnce(new Error('socket hang up'));
    const result = await handleMastodonUpload(form(), 'user-1');
    expect(result.results[0]).toMatchObject({
      success: false,
      errorCode: 'transient',
      error: 'socket hang up',
      idempotencyKey: mastodonIdempotencyKey('slot-1', 'mastodon.example:42'),
    });
  });

  it('revalidates text and media limits at publish time rather than trusting earlier metadata', async () => {
    vi.mocked(fetchMastodonInstance).mockResolvedValueOnce(
      instance('mastodon.example', { videoSizeLimit: 4 }),
    );
    const result = await handleMastodonUpload(
      form({ file: new File([MP4_BYTES], 'clip.mp4', { type: 'video/mp4' }) }),
      'user-1',
    );
    expect(result.results[0]).toMatchObject({ success: false, errorCode: 'content_rejected' });
    expect(uploadMastodonMedia).not.toHaveBeenCalled();
  });
});
