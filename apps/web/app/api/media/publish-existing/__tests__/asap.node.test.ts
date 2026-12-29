import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockBuildExistingMediaForm = vi.hoisted(() =>
  vi.fn((provider: string, ..._rest: unknown[]) => {
    if (provider === 'instagram') throw new Error('form failed');
    return new FormData();
  }),
);
vi.mock('@/app/api/media/publish-existing/publish-form', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/app/api/media/publish-existing/publish-form')>();
  return { ...actual, buildExistingMediaForm: mockBuildExistingMediaForm };
});

const mockDispatchPublish = vi.hoisted(() => {
  const accountIds: Record<string, string> = { youtube: 'UC1', telegram: 'tg-1', instagram: 'ig-1' };
  return vi.fn(async (provider: string) => ({
    provider,
    success: true,
    results: [{ accountId: accountIds[provider] ?? 'ig-1', success: true, videoId: 'vid-1' }],
  }));
});
vi.mock('@/lib/videos/publish-uploaded', () => ({
  dispatchPublish: mockDispatchPublish,
}));

const mockRemove = vi.hoisted(() => vi.fn(async (_paths: string[]): Promise<{ error: { message: string } | null }> => ({ error: null })));
const mockUpdateUpload = vi.hoisted(() => vi.fn(async (_id: string, _expected: string, _patch: Record<string, unknown>) => true));
const mockRelease = vi.hoisted(() => vi.fn(async () => undefined));
const mockClaimUploadForPublish = vi.hoisted(() =>
  vi.fn(async () => ({
    row: { id: 'upload-1', storage_path: 'user-1/upload-1.mp4' },
    media: new Blob([new Uint8Array([1])]),
    release: mockRelease,
    contentType: 'video/mp4',
  })),
);
vi.mock('@/lib/videos/upload-storage', () => ({ createVideoUploadStorage: () => ({ remove: mockRemove }) }));
vi.mock('@/lib/videos/signed-upload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/videos/signed-upload')>();
  return {
    ...actual,
    createSupabaseVideoUploadStore: () => ({ updateUpload: mockUpdateUpload }),
    claimUploadForPublish: mockClaimUploadForPublish,
  };
});

vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), logUploadError: vi.fn() } }));
const mockMarkVideoScriptUsed = vi.hoisted(() => vi.fn(async (_supabase: unknown, _userId: string, _scriptId: string, _source: string) => {}));
vi.mock('@/lib/video-scripts/mark-used', () => ({ markVideoScriptUsed: mockMarkVideoScriptUsed }));

import { logger } from '@/lib/logger';
import { PartialPublishError, asapReplayResponse, publishExistingMediaAsap, publishHeldMedia } from '../asap';

describe('PartialPublishError', () => {
  it('scrubs the upstream error text in its message and keeps the raw cause', () => {
    const error = new PartialPublishError([], new Error('provider failed: api_key=live_secret_value'));

    expect(error.message).toBe('provider failed: api_key=[redacted]');
    expect(error.cause).toBeInstanceOf(Error);
    expect((error.cause as Error).message).toBe('provider failed: api_key=live_secret_value');
  });

  it('keeps a clean upstream message and the default message untouched', () => {
    expect(new PartialPublishError([], new Error('form failed')).message).toBe('form failed');
    expect(new PartialPublishError([], null).message).toBe(
      'publish-existing stopped part-way through its providers',
    );
  });
});
import type { PublishExistingContext } from '../context';
import type { Provider } from '../providers-validation';

function limitsSupabase(): PublishExistingContext['supabase'] {
  const chain: Record<string, unknown> = {
    eq: () => chain,
    in: async () => ({ data: [], error: null }),
  };
  return { from: () => ({ select: () => chain }) } as unknown as PublishExistingContext['supabase'];
}

function imageCtx(): PublishExistingContext {
  const accountIds = {
    youtube: ['UC1'],
    instagram: ['ig-1'],
    bluesky: ['bsky-1'],
    linkedin: [],
    threads: [],
    facebook: [],
    pinterest: [],
    '3speak': [],
    fanvue: [],
    telegram: ['tg-1'],
    tumblr: [],
    ghost: [],
    wordpress: [],
    blogger: [],
    mastodon: [],
    devto: [],
    hashnode: [],
  } satisfies Record<Provider, string[]>;
  return {
    aiLabel: false,
    route: 'POST /api/media/publish-existing',
    supabase: limitsSupabase(),
    userId: 'user-1',
    request: new Request('https://example.com/api/media/publish-existing', { method: 'POST' }),
    input: {
      media: { kind: 'image', imageData: '', contentType: 'image/jpeg' },
      title: 'Held image',
      description: 'Edited outside.',
      personaId: '33333333-3333-4333-8333-333333333333',
      publishing: {
        mode: 'asap',
        providers: ['telegram', 'instagram'],
        accounts: undefined,
        schedule: undefined,
        pinterestBoardId: null,
      },
      tags: undefined,
      privacyStatus: undefined,
      caption: undefined,
      firstComment: null,
      promptVersionId: undefined,
      thumbnailUploadId: undefined,
      idempotencyKey: undefined,
    },
    accountIds,
    reconnectWarning: null,
    copyWarning: null,
    uploadRow: null,
    uploadRows: [],
    image: { buffer: Buffer.from([9]), contentType: 'image/jpeg' },
    thumbnailRow: null,
    thumbnail: null,
    publishKey: 'held-media-key',
    logId: 'log-1',
    startTime: Date.now(),
  };
}

describe('publishHeldMedia', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('throws a PartialPublishError carrying the providers that already published', async () => {
    const error = await publishHeldMedia(imageCtx(), null).then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(PartialPublishError);
    const partial = error as PartialPublishError;
    expect(partial.publishes).toHaveLength(1);
    expect(partial.publishes[0]?.provider).toBe('telegram');
    expect(partial.publishes[0]?.results[0]).toMatchObject({ accountId: 'tg-1', success: true });
    expect(partial.message).toBe('form failed');
    expect(mockDispatchPublish).toHaveBeenCalledTimes(1);
  });

  it('releases the ledger when plan validation throws before publishing', async () => {
    const ctx = imageCtx();
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in']) chain[method] = () => chain;
    chain.then = (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: null, error: { message: 'db down' } }).then(resolve);
    const mastodonCtx: PublishExistingContext = {
      ...ctx,
      supabase: { from: () => chain } as never,
      input: { ...ctx.input, publishing: { ...ctx.input.publishing, providers: ['mastodon'] } },
      accountIds: { ...ctx.accountIds, mastodon: ['md-1'] },
    };
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const ledger = {
      client: {
        rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
          rpcCalls.push({ fn, args });
          return { data: true, error: null };
        }),
      },
      partitions: new Map([
        [
          'mastodon',
          {
            scopeKey: 'direct:existing:abc',
            provider: 'mastodon',
            granted: [{ accountId: 'md-1', claimToken: 'tok-1' }],
            replayed: [],
            waiting: [],
            unknown: [],
            formData: new FormData(),
          },
        ],
      ]),
    } as never;

    await expect(publishHeldMedia(mastodonCtx, ledger)).rejects.toThrow(
      'Failed to load Mastodon account limits: db down',
    );
    expect(mockDispatchPublish).not.toHaveBeenCalled();
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]?.fn).toBe('record_publish_ledger');
    expect(rpcCalls[0]?.args.p_status).toBe('failed');
  });

  it('releases granted ledger claims when the held-media plan validation throws', async () => {
    const rpc = vi.fn(async () => ({ data: true, error: null }));
    const ledger = {
      client: { rpc },
      partitions: new Map([
        [
          'telegram',
          {
            scopeKey: 'scope-1',
            provider: 'telegram',
            granted: [{ accountId: 'tg-1', claimToken: 'claim-1' }],
            replayed: [],
          },
        ],
      ]),
    } as unknown as Parameters<typeof publishHeldMedia>[1];
    const ctx = imageCtx();
    const invalid = { ...ctx, input: { ...ctx.input, description: '' } };

    await expect(publishHeldMedia(invalid, ledger)).rejects.toThrow();

    expect(rpc).toHaveBeenCalledWith(
      'record_publish_ledger',
      expect.objectContaining({ p_status: 'failed' }),
    );
    expect(mockDispatchPublish).not.toHaveBeenCalled();
  });

  it('returns every provider publish when none throws', async () => {
    mockBuildExistingMediaForm.mockImplementation(() => new FormData());

    const publishes = await publishHeldMedia(imageCtx(), null);

    expect(publishes).toHaveLength(2);
    expect(publishes.map((publish) => publish.provider)).toEqual(['telegram', 'instagram']);
  });

  describe('held upload retention', () => {
    function uploadCtx(): PublishExistingContext {
      const ctx = imageCtx();
      return {
        ...ctx,
        input: { ...ctx.input, media: { kind: 'upload', uploadId: 'upload-1' }, publishing: { ...ctx.input.publishing, providers: ['youtube'] } },
        uploadRow: { id: 'upload-1', detected_content_type: 'video/mp4', declared_content_type: 'video/mp4', size_bytes: 1 } as never,
        uploadRows: [{ id: 'upload-1', detected_content_type: 'video/mp4', declared_content_type: 'video/mp4', size_bytes: 1 }] as never,
        image: null,
      };
    }

    function metaUploadCtx(): PublishExistingContext {
      const ctx = uploadCtx();
      return { ...ctx, input: { ...ctx.input, publishing: { ...ctx.input.publishing, providers: ['instagram'] } } };
    }

    it('advertises the upload as a stored reference only when its path is owner-scoped', async () => {
      mockBuildExistingMediaForm.mockImplementation(() => new FormData());

      await publishHeldMedia(metaUploadCtx(), null, true);

      expect(mockBuildExistingMediaForm.mock.calls[0]?.[5]).toEqual({ bucket: 'videos', path: 'user-1/upload-1.mp4' });
    });

    it('omits the reference for a legacy path the handler rejects, publishing from the bytes it still holds', async () => {
      mockClaimUploadForPublish.mockResolvedValueOnce({
        row: { id: 'upload-1', storage_path: 'legacy/upload-1.mp4' },
        media: new Blob([new Uint8Array([1])]),
        release: mockRelease,
        contentType: 'video/mp4',
      } as never);
      mockBuildExistingMediaForm.mockImplementation(() => new FormData());

      await publishHeldMedia(metaUploadCtx(), null, true);

      expect(mockBuildExistingMediaForm.mock.calls[0]?.[5]).toBeNull();
      expect(mockBuildExistingMediaForm.mock.calls[0]?.[2]).toBeInstanceOf(Blob);
      expect(mockDispatchPublish).toHaveBeenCalledTimes(1);
    });

    it('keeps the upload of a held slot when an account failed', async () => {
      mockDispatchPublish.mockResolvedValueOnce({ provider: 'youtube', success: false, results: [{ accountId: 'UC1', success: false }] } as never);

      await publishHeldMedia(uploadCtx(), null, true);

      expect(mockDispatchPublish).toHaveBeenCalledTimes(1);
      expect(mockRemove).not.toHaveBeenCalled();
    });

    it('removes the upload of a held slot once every account published', async () => {
      await publishHeldMedia(uploadCtx(), null, true);

      expect(mockRemove).toHaveBeenCalledWith(['user-1/upload-1.mp4']);
    });

    it('keeps the upload of a held slot when the publish stopped part-way after an account published', async () => {
      mockBuildExistingMediaForm.mockImplementation((provider: string) => {
        if (provider === 'instagram') throw new Error('form failed');
        return new FormData();
      });
      const ctx = uploadCtx();
      const twoProviders = { ...ctx, input: { ...ctx.input, publishing: { ...ctx.input.publishing, providers: ['telegram', 'instagram'] as Provider[] } } };

      const error = await publishHeldMedia(twoProviders, null, true).then(
        () => null,
        (thrown: unknown) => thrown,
      );

      expect(error).toBeInstanceOf(PartialPublishError);
      expect((error as PartialPublishError).publishes.map((publish) => publish.success)).toEqual([true]);
      expect(mockRemove).not.toHaveBeenCalled();
    });

    describe('thumbnail', () => {
      const THUMBNAIL_ROW = { id: 'thumb-1', storage_path: 'user-1/direct-uploads/thumb-1.jpg' };

      function thumbnailCtx(): PublishExistingContext {
        return { ...uploadCtx(), thumbnailRow: THUMBNAIL_ROW as never };
      }

      it('removes the thumbnail and marks its upload consumed with the video once every account published', async () => {
        await publishHeldMedia(thumbnailCtx(), null, true);

        expect(mockRemove).toHaveBeenCalledWith(['user-1/direct-uploads/thumb-1.jpg']);
        expect(mockUpdateUpload).toHaveBeenCalledWith('thumb-1', 'ready', expect.objectContaining({ status: 'consumed' }));
      });

      it('keeps the thumbnail of a held slot when an account failed, like the video', async () => {
        mockDispatchPublish.mockResolvedValueOnce({ provider: 'youtube', success: false, results: [{ accountId: 'UC1', success: false }] } as never);

        await publishHeldMedia(thumbnailCtx(), null, true);

        expect(mockRemove).not.toHaveBeenCalled();
        expect(mockUpdateUpload).not.toHaveBeenCalled();
      });

      it('always removes the thumbnail of a direct publish with its video', async () => {
        mockDispatchPublish.mockResolvedValueOnce({ provider: 'youtube', success: false, results: [{ accountId: 'UC1', success: false }] } as never);

        await publishHeldMedia(thumbnailCtx(), null);

        expect(mockRemove).toHaveBeenCalledWith(['user-1/direct-uploads/thumb-1.jpg']);
        expect(mockUpdateUpload).toHaveBeenCalledWith('thumb-1', 'ready', expect.objectContaining({ status: 'consumed' }));
      });

      it('leaves the thumbnail upload ready for the sweep when its file could not be removed, and logs', async () => {
        mockRemove.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: 'storage down' } });

        await publishHeldMedia(thumbnailCtx(), null, true);

        expect(mockUpdateUpload).not.toHaveBeenCalled();
        expect(logger.error).toHaveBeenCalledWith('[publish-existing] thumbnail cleanup failed', expect.any(Error), {
          upload_id: 'thumb-1',
          user_id: 'user-1',
        });
      });

      it('touches no thumbnail when the post has none', async () => {
        await publishHeldMedia(uploadCtx(), null, true);

        expect(mockRemove).toHaveBeenCalledTimes(1);
        expect(mockUpdateUpload).not.toHaveBeenCalled();
      });
    });

    it('always removes the upload of a direct publish, which has no slot to retry', async () => {
      mockDispatchPublish.mockResolvedValueOnce({ provider: 'youtube', success: false, results: [{ accountId: 'UC1', success: false }] } as never);

      await publishHeldMedia(uploadCtx(), null);

      expect(mockRemove).toHaveBeenCalledWith(['user-1/upload-1.mp4']);
    });
  });
});

describe('publishExistingMediaAsap near-duplicate copy warning', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBuildExistingMediaForm.mockImplementation(() => new FormData());
  });

  it('publishes and returns the warning naming the similar post', async () => {
    const copyWarning = {
      code: 'NEAR_DUPLICATE_COPY' as const,
      similarPost: { id: 'slot-old', title: 'Held image', similarity: 0.75 },
    };
    const ctx = imageCtx();
    ctx.copyWarning = copyWarning;

    const response = await publishExistingMediaAsap(ctx, null);

    expect(mockDispatchPublish).toHaveBeenCalledTimes(2);
    await expect(response.json()).resolves.toMatchObject({ success: true, mode: 'asap', warnings: [copyWarning] });
  });

  it('omits warnings when the copy is new', async () => {
    const response = await publishExistingMediaAsap(imageCtx(), null);

    await expect(response.json()).resolves.not.toHaveProperty('warnings');
  });

  it('marks the linked script used once a provider published', async () => {
    const ctx = imageCtx();
    ctx.input = { ...ctx.input, scriptId: 'script-1' };

    await publishExistingMediaAsap(ctx, null);

    expect(mockMarkVideoScriptUsed).toHaveBeenCalledWith(ctx.supabase, 'user-1', 'script-1', 'publish-existing');
  });

  it('still answers success when marking the script used fails after a publish, and logs a warning', async () => {
    mockMarkVideoScriptUsed.mockRejectedValueOnce(new Error('scripts table down'));
    const ctx = imageCtx();
    ctx.input = { ...ctx.input, scriptId: 'script-1' };

    const response = await publishExistingMediaAsap(ctx, null);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true, mode: 'asap' });
    expect(logger.warn).toHaveBeenCalledWith('[publish-existing] script-used bookkeeping failed after publish', {
      script_id: 'script-1',
      log_id: 'log-1',
      user_id: 'user-1',
      error: 'scripts table down',
    });
  });

  it('logs the stringified cause when marking the script used rejects with a non-Error', async () => {
    mockMarkVideoScriptUsed.mockRejectedValueOnce('plain failure');
    const ctx = imageCtx();
    ctx.input = { ...ctx.input, scriptId: 'script-1' };

    const response = await publishExistingMediaAsap(ctx, null);

    expect(response.status).toBe(200);
    expect(logger.warn).toHaveBeenCalledWith('[publish-existing] script-used bookkeeping failed after publish', {
      script_id: 'script-1',
      log_id: 'log-1',
      user_id: 'user-1',
      error: 'plain failure',
    });
  });

  it('leaves the linked script in production when every provider failed', async () => {
    const failed = (provider: string) => ({ provider, success: false, results: [{ accountId: 'UC1', success: false }] });
    mockDispatchPublish.mockResolvedValueOnce(failed('telegram') as never).mockResolvedValueOnce(failed('instagram') as never);
    const ctx = imageCtx();
    ctx.input = { ...ctx.input, scriptId: 'script-1' };

    await publishExistingMediaAsap(ctx, null);

    expect(mockMarkVideoScriptUsed).not.toHaveBeenCalled();
  });
});

describe('publishExistingMediaAsap partial publish failure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBuildExistingMediaForm.mockImplementation((provider: string) => {
      if (provider === 'instagram') throw new Error('form failed');
      return new FormData();
    });
  });

  it('answers 500 with the providers that already published and the error', async () => {
    const ctx = imageCtx();
    ctx.input = { ...ctx.input, scriptId: 'script-1' };
    const response = await publishExistingMediaAsap(ctx, null);

    expect(response.status).toBe(500);
    const body = (await response.json()) as {
      success: boolean;
      error: string;
      mode: string;
      mediaKind: string;
      publishes: Array<{ provider: string; success: boolean; results: Array<{ accountId: string; success: boolean }> }>;
    };
    expect(body.success).toBe(false);
    expect(body.error).toBe('form failed');
    expect(body.mode).toBe('asap');
    expect(body.mediaKind).toBe('image');
    expect(body.publishes).toHaveLength(1);
    expect(body.publishes[0]).toMatchObject({ provider: 'telegram', success: true });
    expect(body.publishes[0]?.results[0]).toMatchObject({ accountId: 'tg-1', success: true });
    expect(mockDispatchPublish).toHaveBeenCalledTimes(1);
    expect(mockMarkVideoScriptUsed).toHaveBeenCalledWith(ctx.supabase, 'user-1', 'script-1', 'publish-existing');
  });

  it('still answers 500 with the partial publishes when marking the script used fails on the partial path', async () => {
    mockMarkVideoScriptUsed.mockRejectedValueOnce(new Error('scripts table down'));
    const ctx = imageCtx();
    ctx.input = { ...ctx.input, scriptId: 'script-1' };

    const response = await publishExistingMediaAsap(ctx, null);

    expect(response.status).toBe(500);
    const body = (await response.json()) as { success: boolean; publishes: Array<{ provider: string }> };
    expect(body.success).toBe(false);
    expect(body.publishes).toHaveLength(1);
    expect(body.publishes[0]).toMatchObject({ provider: 'telegram' });
    expect(logger.warn).toHaveBeenCalledWith('[publish-existing] script-used bookkeeping failed after publish', {
      script_id: 'script-1',
      log_id: 'log-1',
      user_id: 'user-1',
      error: 'scripts table down',
    });
  });
});

describe('asapReplayResponse', () => {
  it('keeps the near-duplicate copy warning on a ledger replay', async () => {
    const copyWarning = {
      code: 'NEAR_DUPLICATE_COPY' as const,
      similarPost: { id: 'slot-old', title: 'Held image', similarity: 0.75 },
    };
    const input = {
      media: { kind: 'upload', uploadId: '22222222-2222-4222-8222-222222222222' },
      publishing: { mode: 'asap', providers: ['youtube'] },
    } as unknown as Parameters<typeof asapReplayResponse>[0];
    const ledger = { client: {} as never, partitions: new Map() } as unknown as Parameters<typeof asapReplayResponse>[3];

    const response = asapReplayResponse(input, 'user-1', 'log-1', ledger, copyWarning);

    await expect(response.json()).resolves.toMatchObject({ replayed: true, warnings: [copyWarning] });
  });

  it('omits warnings when the copy is new', async () => {
    const input = {
      media: { kind: 'upload', uploadId: '22222222-2222-4222-8222-222222222222' },
      publishing: { mode: 'asap', providers: ['youtube'] },
    } as unknown as Parameters<typeof asapReplayResponse>[0];
    const ledger = { client: {} as never, partitions: new Map() } as unknown as Parameters<typeof asapReplayResponse>[3];

    const response = asapReplayResponse(input, 'user-1', 'log-1', ledger);

    await expect(response.json()).resolves.not.toHaveProperty('warnings');
  });
});

describe('publishHeldMedia text-only Blogger', () => {
  function textCtx(): PublishExistingContext {
    const ctx = imageCtx();
    return {
      ...ctx,
      input: {
        ...ctx.input,
        media: { kind: 'text' },
        title: 'Porto notes',
        description: '<p>Hello</p>',
        publishing: { ...ctx.input.publishing, mode: 'asap', schedule: undefined, providers: ['blogger'] },
      },
      accountIds: { ...ctx.accountIds, blogger: ['blog-1'] },
      image: null,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockBuildExistingMediaForm.mockImplementation(() => new FormData());
  });

  it('publishes a text-only post with no media and the static text/plain content type', async () => {
    const publishes = await publishHeldMedia(textCtx(), null);

    expect(publishes).toHaveLength(1);
    expect(publishes[0]?.provider).toBe('blogger');
    expect(mockDispatchPublish).toHaveBeenCalledTimes(1);
    const call = mockBuildExistingMediaForm.mock.calls[0] as unknown[];
    expect(call[0]).toBe('blogger');
    expect(call[2]).toBeNull();
    expect(call[3]).toBe('text/plain');
    expect(call[5]).toBeNull();
  });

  it('returns mediaKind text from the ASAP response', async () => {
    const response = await publishExistingMediaAsap(textCtx(), null);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      mode: 'asap',
      mediaKind: 'text',
      publishes: [{ provider: 'blogger', success: true }],
    });
  });
});
