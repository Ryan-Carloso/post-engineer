import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'log-id'), warn: vi.fn(() => 'log-id'), info: vi.fn(() => 'log-id'), generateLogId: vi.fn(() => 'log-1') },
}));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
const afterWork = vi.hoisted(() => [] as Array<() => unknown>);
const mockSyncMetricsAlarm = vi.hoisted(() => vi.fn(async (_userId: string) => 'scheduled'));
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, after: (work: () => unknown) => afterWork.push(work) };
});
vi.mock('@/lib/metrics/metrics-alarm', () => ({ syncMetricsAlarm: mockSyncMetricsAlarm }));
const mockSyncSlotDispatch = vi.hoisted(() => vi.fn(async (_slotId: string) => 'scheduled'));
vi.mock('@/lib/dispatch/dispatch', () => ({ syncSlotDispatch: mockSyncSlotDispatch }));

const mockClaimAsapLedger = vi.hoisted(() =>
  vi.fn(async (_scopeKey: string, _userId: string, _providers: unknown, _accountIds: unknown) => ({ client: {}, partitions: new Map() })),
);
const mockHasGrantedAccounts = vi.hoisted(() => vi.fn(() => true));
const mockReleaseAsapLedger = vi.hoisted(() => vi.fn(async (_ledger: unknown, _error: unknown) => {}));
const mockPublishHeldMedia = vi.hoisted(() =>
  vi.fn(async (_ctx: unknown, _ledger: unknown, _keepMediaOnFailure?: boolean): Promise<ProviderPublish[]> => [
    {
      provider: 'youtube',
      success: true,
      results: [{ accountId: 'UC1', success: true, videoId: 'vid-1', videoUrl: 'https://youtube.com/watch?v=vid-1' }],
    },
  ]),
);
vi.mock('@/app/api/media/publish-existing/asap', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/app/api/media/publish-existing/asap')>();
  return {
    ...actual,
    claimAsapLedger: mockClaimAsapLedger,
    hasGrantedAccounts: mockHasGrantedAccounts,
    publishHeldMedia: mockPublishHeldMedia,
    releaseAsapLedger: mockReleaseAsapLedger,
  };
});

const mockGetUpload = vi.hoisted(() =>
  vi.fn(
    async (): Promise<{
      id: string;
      user_id: string;
      storage_path: string;
      declared_content_type: string;
      detected_content_type: string;
      status: string;
      expires_at: string;
    } | null> => ({
      id: 'upload-1',
      user_id: 'user-1',
      storage_path: 'user-1/direct-uploads/upload-1.mp4',
      declared_content_type: 'video/mp4',
      detected_content_type: 'video/mp4',
      status: 'ready',
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }),
  ),
);
const mockUpdateUpload = vi.hoisted(() =>
  vi.fn(async (_id: string, _expected: string, _patch: Record<string, unknown>) => true),
);
const mockThumbnailOpen = vi.hoisted(() => vi.fn(async (_path: string, _maxBytes: number): Promise<{ blob: Blob; release: () => Promise<void> } | null> => null));
vi.mock('@/lib/videos/upload-storage', () => ({ createVideoUploadStorage: () => ({ open: mockThumbnailOpen }) }));
vi.mock('@/lib/videos/signed-upload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/videos/signed-upload')>();
  return {
    ...actual,
    createSupabaseVideoUploadStore: () => ({ getUpload: mockGetUpload, updateUpload: mockUpdateUpload }),
  };
});

import { publishHeldSlot, type HeldSlot } from '../publish-held';
import { VideoUploadError } from '@/lib/videos/signed-upload';
import { PartialPublishError, type ProviderPublish } from '@/app/api/media/publish-existing/asap';
import { logger } from '@/lib/logger';

const USER_ID = 'user-1';
const ROUTE = 'POST /api/schedule/slots/[slotId]/approve';
const VIDEO_UPLOAD_TTL_MS = 15 * 60 * 1000;

const futureSlotAt = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const awaitingSlot: HeldSlot = {
  id: 'slot-1',
  schedule_id: 's1',
  status: 'awaiting_approval',
  title: 'Held video',
  description: 'Edited outside.',
  slot_at: futureSlotAt(),
  media_ref: 'upload-1',
  media_kind: 'upload',
  media_content_type: 'video/mp4',
  first_comment: null,
  youtube_tags: null,
  youtube_privacy: null,
  thumbnail_upload_id: null,
  script_id: null,
};

const scheduleRow = {
  id: 's1',
  user_id: USER_ID,
  persona_id: 'p1',
  providers: ['youtube'],
  pinterest_board_id: null,
  youtube_account_ids: ['UC1'],
  instagram_account_ids: [],
  bluesky_account_ids: [],
  linkedin_account_ids: [],
  threads_account_ids: [],
  facebook_account_ids: [],
  pinterest_account_ids: [],
  threespeak_account_ids: [],
  rumble_account_ids: [],
  fanvue_account_ids: [],
  telegram_account_ids: [],
};

interface ChainCall {
  table: string;
  op: string;
  args: unknown[];
}

function mockServiceClient(options: {
  schedule?: unknown;
  scheduleError?: unknown;
  persona?: unknown;
  personaError?: unknown;
  claimConflict?: boolean;
  download?: unknown;
} = {}) {
  const calls: ChainCall[] = [];
  const updates: Array<{ patch: Record<string, unknown> }> = [];
  const makeChain = (table: string) => {
    const chain: Record<string, unknown> = {};
    const track = (op: string) =>
      vi.fn((...args: unknown[]) => {
        calls.push({ table, op, args });
        return chain;
      });
    Object.assign(chain, {
      select: track('select'),
      eq: track('eq'),
      in: track('in'),
      order: track('order'),
      update: vi.fn((patch: Record<string, unknown>) => {
        calls.push({ table, op: 'update', args: [patch] });
        updates.push({ patch });
        return chain;
      }),
      maybeSingle: vi.fn(async () => {
        if (table === 'schedules')
          return { data: 'schedule' in options ? options.schedule : scheduleRow, error: options.scheduleError ?? null };
        if (table === 'personas') return { data: options.persona ?? { ai_label: true }, error: options.personaError ?? null };
        return { data: null, error: null };
      }),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(
          table === 'persona_default_accounts'
            ? { data: [{ provider: 'youtube', provider_account_id: 'UC1' }, { provider: 'instagram', provider_account_id: 'ig-1' }], error: null }
            : { data: null, error: null },
        ).then(resolve),
      single: vi.fn(async () => {
        const updateCount = calls.filter((c) => c.table === 'scheduled_posts' && c.op === 'update').length;
        if (options.claimConflict === true && updateCount === 1) return { data: null, error: { code: 'PGRST116' } };
        return { data: { id: 'slot-1' }, error: null };
      }),
    });
    return chain;
  };
  const storageDownload = vi.fn(
    async () =>
      options.download ?? {
        data: new Blob([new Uint8Array([9])], { type: 'image/jpeg' }),
        error: null,
      },
  );
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ data: null, error: null }));
  const client = {
    from: vi.fn((table: string) => makeChain(table)),
    storage: { from: vi.fn(() => ({ download: storageDownload })) },
    rpc,
  };
  return { client, calls, updates, storageDownload, rpc };
}

function request(): Request {
  return new Request('https://example.com/api/schedule/slots/slot-1/approve', { method: 'POST' });
}

describe('publishHeldSlot', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('publishes a held video upload and records published outcomes', async () => {
    const { client, updates } = mockServiceClient();

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { success: boolean; status: string; publishes: unknown };
    expect(body.success).toBe(true);
    expect(body.status).toBe('published');
    expect(mockUpdateUpload).toHaveBeenCalledWith(
      'upload-1',
      'ready',
      expect.objectContaining({ expires_at: expect.any(String) }),
    );
    const expiresAt = String((mockUpdateUpload.mock.calls[0]?.[2] as { expires_at?: string } | undefined)?.expires_at ?? '');
    expect(Math.abs(Date.parse(expiresAt) - (Date.now() + VIDEO_UPLOAD_TTL_MS))).toBeLessThan(60_000);
    const ledgerArgs = mockClaimAsapLedger.mock.calls[0];
    expect(ledgerArgs?.[0]).toBe('direct:existing:slot-1');
    expect(ledgerArgs?.[1]).toBe(USER_ID);
    expect(ledgerArgs?.[2]).toEqual(['youtube']);
    expect((ledgerArgs?.[3] as Record<string, string[]>)?.youtube).toEqual(['UC1']);
    const claim = updates[0]?.patch as Record<string, unknown>;
    expect(claim.status).toBe('publishing');
    const leaseAt = Date.parse(String(claim.publish_not_before ?? ''));
    expect(Math.abs(leaseAt - (Date.now() + 30 * 60 * 1000))).toBeLessThan(60_000);
    const final = updates[1]?.patch as Record<string, unknown>;
    expect(final.status).toBe('published');
    expect(final.published_at).toEqual(expect.any(String));
    const outcomes = final.publish_outcomes as Array<Record<string, unknown>>;
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      provider: 'youtube',
      accountId: 'UC1',
      status: 'published',
      code: null,
      requiresUser: false,
      videoUrl: 'https://youtube.com/watch?v=vid-1',
    });
    const heldCtx = mockPublishHeldMedia.mock.calls[0]?.[0] as { aiLabel?: boolean; uploadRow?: { id?: string } } | undefined;
    expect(heldCtx?.aiLabel).toBe(true);
    expect(heldCtx?.uploadRow?.id).toBe('upload-1');
    expect(mockSyncSlotDispatch.mock.calls).toEqual([['slot-1'], ['slot-1']]);
  });

  it.each([
    ['a missing description', { ...awaitingSlot, description: null }, scheduleRow, 'no video description'],
    ['an unsupported provider', awaitingSlot, { ...scheduleRow, providers: ['myspace'] }, 'unsupported publish provider: myspace'],
    ['no provider account', awaitingSlot, { ...scheduleRow, youtube_account_ids: [] }, 'youtube publish requires at least one account id'],
  ])('answers 409 for %s before claiming media or the ledger', async (_label, slot, schedule, message) => {
    const { client, updates } = mockServiceClient({ schedule });

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot, route: ROUTE });

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string; error?: string };
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.error).toContain(message);
    expect(mockUpdateUpload).not.toHaveBeenCalled();
    expect(mockClaimAsapLedger).not.toHaveBeenCalled();
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it('publishes with the YouTube tags and privacy stored on the slot', async () => {
    const { client } = mockServiceClient();
    const slot = { ...awaitingSlot, youtube_tags: ['porto', 'walks'], youtube_privacy: 'unlisted' };

    await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot, route: ROUTE });

    const heldCtx = mockPublishHeldMedia.mock.calls[0]?.[0] as { input?: { tags?: string[]; privacyStatus?: string } } | undefined;
    expect(heldCtx?.input?.tags).toEqual(['porto', 'walks']);
    expect(heldCtx?.input?.privacyStatus).toBe('unlisted');
  });

  it('marks the linked script used when the held video publishes', async () => {
    const { client, calls } = mockServiceClient();
    const slot = { ...awaitingSlot, script_id: 'script-1' };

    await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot, route: ROUTE });

    const scriptCalls = calls.filter((call) => call.table === 'video_scripts');
    expect(scriptCalls).toContainEqual({ table: 'video_scripts', op: 'update', args: [{ status: 'used' }] });
    expect(scriptCalls.filter((call) => call.op === 'eq').map((call) => call.args)).toEqual([
      ['id', 'script-1'],
      ['user_id', USER_ID],
      ['status', 'in_production'],
    ]);
  });

  it('leaves the linked script in production when the held video fails', async () => {
    mockPublishHeldMedia.mockResolvedValueOnce([
      { provider: 'youtube', success: false, results: [{ accountId: 'UC1', success: false, error: 'rejected' }] },
    ]);
    const { client, calls } = mockServiceClient();
    const slot = { ...awaitingSlot, script_id: 'script-1' };

    await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot, route: ROUTE });

    expect(calls.some((call) => call.table === 'video_scripts')).toBe(false);
  });

  it('derives YouTube tags from the title and publishes public when the slot stored none', async () => {
    const { client } = mockServiceClient();

    await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    const heldCtx = mockPublishHeldMedia.mock.calls[0]?.[0] as { input?: { tags?: string[]; privacyStatus?: string } } | undefined;
    expect(heldCtx?.input?.tags).toEqual(['held', 'video']);
    expect(heldCtx?.input?.privacyStatus).toBe('public');
  });

  it('asks the held publish to keep the upload unless every account publishes, and keeps nothing on full success', async () => {
    const { client, rpc } = mockServiceClient();

    await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(mockPublishHeldMedia.mock.calls[0]?.[2]).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('forwards the held slot first comment to the publish input', async () => {
    const { client } = mockServiceClient();
    const slot = { ...awaitingSlot, first_comment: 'Link in bio' };

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot, route: ROUTE });

    expect(response.status).toBe(200);
    const heldCtx = mockPublishHeldMedia.mock.calls[0]?.[0] as { input?: { firstComment?: string | null } } | undefined;
    expect(heldCtx?.input?.firstComment).toBe('Link in bio');
  });

  it('sets the owner metrics alarm after the response once the held post publishes', async () => {
    afterWork.length = 0;
    const { client } = mockServiceClient();
    await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });
    expect(afterWork).toHaveLength(1);
    expect(mockSyncMetricsAlarm).not.toHaveBeenCalled();
    await afterWork[0]?.();
    expect(mockSyncMetricsAlarm).toHaveBeenCalledWith(USER_ID);
  });

  it('sets no metrics alarm when every provider fails', async () => {
    afterWork.length = 0;
    mockPublishHeldMedia.mockResolvedValueOnce([
      { provider: 'youtube', success: false, results: [{ accountId: 'UC1', success: false, error: 'nope', errorCode: 'token_expired' }] },
    ]);
    const { client } = mockServiceClient();
    await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });
    expect(afterWork).toEqual([]);
  });

  it('marks the slot failed with its first failure reason and keeps its media when every provider fails', async () => {
    mockPublishHeldMedia.mockResolvedValueOnce([
      {
        provider: 'youtube',
        success: false,
        results: [{ accountId: 'UC1', success: false, error: 'Bluesky token expired', errorCode: 'token_expired' }],
      },
    ]);
    const { client, updates, rpc } = mockServiceClient();

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string };
    expect(body.status).toBe('failed');
    const final = updates[1]?.patch as Record<string, unknown>;
    expect(final.status).toBe('failed');
    expect(final).not.toHaveProperty('published_at');
    expect(final.error).toBe('publish failed: Bluesky token expired');
    expect(rpc).toHaveBeenCalledWith('retain_slot_media', expect.objectContaining({ p_slot_id: 'slot-1' }));
    const expiresAt = Date.parse(String(rpc.mock.calls[0]?.[1]?.p_expires_at ?? ''));
    expect(Math.abs(expiresAt - (Date.now() + 7 * 24 * 60 * 60 * 1000))).toBeLessThan(60_000);
    const outcomes = final.publish_outcomes as Array<Record<string, unknown>>;
    expect(outcomes[0]).toMatchObject({
      provider: 'youtube',
      accountId: 'UC1',
      status: 'failed',
      code: 'token_expired',
      requiresUser: true,
    });
  });

  it('marks a partial failure published and keeps the failed outcome', async () => {
    mockPublishHeldMedia.mockResolvedValueOnce([
      {
        provider: 'youtube',
        success: true,
        results: [{ accountId: 'UC1', success: true, videoId: 'vid-1' }],
      },
      {
        provider: 'instagram',
        success: false,
        results: [{ accountId: 'ig-1', success: false, error: 'boom', errorCode: 'transient' }],
      },
    ]);
    const { client, updates, rpc } = mockServiceClient({
      schedule: { ...scheduleRow, providers: ['youtube', 'instagram'], instagram_account_ids: ['ig-1'] },
    });

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string };
    expect(body.status).toBe('published');
    const final = updates[1]?.patch as Record<string, unknown>;
    const outcomes = final.publish_outcomes as Array<Record<string, unknown>>;
    expect(outcomes).toHaveLength(2);
    expect(outcomes[1]).toMatchObject({ provider: 'instagram', status: 'failed', code: 'transient', requiresUser: false });
    expect(final).not.toHaveProperty('error');
    expect(rpc).toHaveBeenCalledWith('retain_slot_media', expect.objectContaining({ p_slot_id: 'slot-1' }));
  });

  it('returns 409 when the slot claim loses the race', async () => {
    const { client, updates } = mockServiceClient({ claimConflict: true });

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('SLOT_NOT_AWAITING_APPROVAL');
    expect(updates).toHaveLength(1);
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
    expect(mockSyncSlotDispatch).not.toHaveBeenCalled();
    const claimedLedger = await mockClaimAsapLedger.mock.results[0]?.value;
    expect(mockReleaseAsapLedger).toHaveBeenCalledTimes(1);
    expect(mockReleaseAsapLedger).toHaveBeenCalledWith(claimedLedger, { code: 'PGRST116' });
  });

  it('returns 409 when no accounts are granted, without claiming the slot', async () => {
    mockHasGrantedAccounts.mockReturnValueOnce(false);
    const { client, updates } = mockServiceClient();

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(409);
    expect(updates).toHaveLength(0);
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
    const claimedLedger = await mockClaimAsapLedger.mock.results[0]?.value;
    expect(mockReleaseAsapLedger).toHaveBeenCalledTimes(1);
    expect(mockReleaseAsapLedger).toHaveBeenCalledWith(claimedLedger, expect.any(Error));
    expect((mockReleaseAsapLedger.mock.calls[0]?.[1] as Error).message).toBe(
      'The accounts for this post are busy with another publish.',
    );
  });

  it('returns 409 when the upload extension fails, without claiming the slot', async () => {
    mockUpdateUpload.mockResolvedValueOnce(false);
    const { client, updates } = mockServiceClient();

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('VIDEO_UPLOAD_CONSUMED');
    expect(updates).toHaveLength(0);
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  it('reverts the slot to awaiting_approval when the publish media claim fails', async () => {
    mockPublishHeldMedia.mockRejectedValueOnce(new VideoUploadError('This video upload has expired. Mint a new one.', 410, 'VIDEO_UPLOAD_EXPIRED'));
    const { client, updates, rpc } = mockServiceClient();

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(410);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('VIDEO_UPLOAD_EXPIRED');
    expect(updates).toHaveLength(2);
    expect((updates[1]?.patch as Record<string, unknown>).status).toBe('awaiting_approval');
    expect((updates[1]?.patch as Record<string, unknown>).publish_not_before).toBeNull();
    expect(rpc).toHaveBeenCalledWith('retain_slot_media', expect.objectContaining({ p_slot_id: 'slot-1' }));
    expect(mockSyncSlotDispatch.mock.calls).toEqual([['slot-1'], ['slot-1']]);
    const claimedLedger = await mockClaimAsapLedger.mock.results[0]?.value;
    expect(mockReleaseAsapLedger).toHaveBeenCalledTimes(1);
    expect(mockReleaseAsapLedger).toHaveBeenCalledWith(
      claimedLedger,
      expect.objectContaining({ code: 'VIDEO_UPLOAD_EXPIRED' }),
    );
  });

  it('keeps a partial publish instead of reverting when a later provider throws', async () => {
    mockPublishHeldMedia.mockRejectedValueOnce(
      new PartialPublishError(
        [
          {
            provider: 'youtube',
            success: true,
            results: [{ accountId: 'UC1', success: true, videoId: 'vid-1', videoUrl: 'https://youtube.com/watch?v=vid-1' }],
          },
        ],
        new Error('settle failed'),
      ),
    );
    const { client, updates } = mockServiceClient();

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { success: boolean; status: string; publishes: unknown[] };
    expect(body.success).toBe(true);
    expect(body.status).toBe('published');
    expect(body.publishes).toHaveLength(1);
    expect(updates).toHaveLength(2);
    const final = updates[1]?.patch as Record<string, unknown>;
    expect(final.status).toBe('published');
    expect(final.published_at).toEqual(expect.any(String));
    const outcomes = final.publish_outcomes as Array<Record<string, unknown>>;
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      provider: 'youtube',
      accountId: 'UC1',
      status: 'published',
      code: null,
      requiresUser: false,
      videoUrl: 'https://youtube.com/watch?v=vid-1',
    });
    expect(mockReleaseAsapLedger).toHaveBeenCalledTimes(1);
    expect(mockSyncSlotDispatch.mock.calls).toEqual([['slot-1'], ['slot-1']]);
  });

  it('reverts the slot when the partial publish published nothing', async () => {
    mockPublishHeldMedia.mockRejectedValueOnce(new PartialPublishError([], new Error('form failed')));
    const { client, updates } = mockServiceClient();

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(500);
    expect(updates).toHaveLength(2);
    expect((updates[1]?.patch as Record<string, unknown>).status).toBe('awaiting_approval');
    expect(mockReleaseAsapLedger).toHaveBeenCalledTimes(1);
  });

  it('downloads a held image and publishes it with the stored bytes', async () => {
    const { client, storageDownload } = mockServiceClient();
    const imageSlot: HeldSlot = { ...awaitingSlot, media_kind: 'image', media_ref: 'scheduled-media/user-1/img.jpg', media_content_type: 'image/jpeg' };

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: imageSlot, route: ROUTE });

    expect(response.status).toBe(200);
    expect(storageDownload).toHaveBeenCalledWith('scheduled-media/user-1/img.jpg');
    expect(mockUpdateUpload).not.toHaveBeenCalled();
    const heldCtx = mockPublishHeldMedia.mock.calls[0]?.[0] as { uploadRow?: unknown; image?: { contentType?: string } } | undefined;
    expect(heldCtx?.uploadRow).toBeNull();
    expect(heldCtx?.image?.contentType).toBe('image/jpeg');
  });

  it('returns 404 when the schedule is gone', async () => {
    const { client } = mockServiceClient({ schedule: null });

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(404);
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  it('answers 500 when the publish schedule lookup fails', async () => {
    const { client } = mockServiceClient({ scheduleError: { message: 'connection reset' } });

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(500);
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  it('answers 404 when the held upload is gone', async () => {
    mockGetUpload.mockResolvedValueOnce(null);
    const { client } = mockServiceClient();

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(404);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('VIDEO_UPLOAD_NOT_FOUND');
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  it('answers 409 when the held slot has no media', async () => {
    const { client } = mockServiceClient();
    const noMediaSlot: HeldSlot = { ...awaitingSlot, media_kind: null, media_ref: null };

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: noMediaSlot, route: ROUTE });

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string; error?: string };
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.error).toContain('media is required');
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  it('answers 500 when the held image has an unknown content type', async () => {
    const { client } = mockServiceClient();
    const badImageSlot: HeldSlot = { ...awaitingSlot, media_kind: 'image', media_ref: 'scheduled-media/user-1/img.gif', media_content_type: 'image/gif' };

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: badImageSlot, route: ROUTE });

    expect(response.status).toBe(500);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('MEDIA_CONTENT_TYPE_UNKNOWN');
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  it('answers 400 when the held image is missing from storage', async () => {
    const { client } = mockServiceClient({ download: { data: null, error: { message: 'Object not found', status: 404 } } });
    const imageSlot: HeldSlot = { ...awaitingSlot, media_kind: 'image', media_ref: 'scheduled-media/user-1/img.jpg', media_content_type: 'image/jpeg' };

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: imageSlot, route: ROUTE });

    expect(response.status).toBe(400);
    const body = (await response.json()) as { code?: string; error?: string };
    expect(body.code).toBe('VIDEO_UPLOAD_FILE_MISSING');
    expect(body.error).toContain('stored image for this post is missing');
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  it('answers 500 and logs when the held image download fails for another reason', async () => {
    const { client } = mockServiceClient({ download: { data: null, error: { message: 'pool exhausted', status: 503 } } });
    const imageSlot: HeldSlot = { ...awaitingSlot, media_kind: 'image', media_ref: 'scheduled-media/user-1/img.jpg', media_content_type: 'image/jpeg' };

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: imageSlot, route: ROUTE });

    expect(response.status).toBe(500);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  it('answers 409 when the schedule has no providers', async () => {
    const { client } = mockServiceClient({ schedule: { ...scheduleRow, providers: [] } });

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string; error?: string };
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.error).toContain('at least one publish provider is required');
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  it('publishes a legacy persona-less held slot without fabricating a persona id', async () => {
    const { client, calls } = mockServiceClient({ schedule: { ...scheduleRow, persona_id: null } });

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: { ...awaitingSlot, first_comment: 'First!' }, route: ROUTE });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { success: boolean; status: string };
    expect(body).toMatchObject({ success: true, status: 'published' });
    expect(calls.some((call) => call.table === 'personas')).toBe(false);
  });

  it('answers 500 when the persona lookup fails', async () => {
    const { client } = mockServiceClient({ personaError: { message: 'db down' } });

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(500);
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  it('answers 500 when the ledger claim throws', async () => {
    mockClaimAsapLedger.mockRejectedValueOnce(new Error('redis down'));
    const { client } = mockServiceClient();

    const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

    expect(response.status).toBe(500);
    expect(mockPublishHeldMedia).not.toHaveBeenCalled();
  });

  describe('thumbnail', () => {
    const THUMBNAIL_ID = 'thumb-1';
    const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const thumbnailRow = {
      id: THUMBNAIL_ID,
      user_id: USER_ID,
      storage_path: `${USER_ID}/direct-uploads/${THUMBNAIL_ID}.jpg`,
      declared_content_type: 'image/jpeg',
      detected_content_type: 'image/jpeg',
      status: 'ready',
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };

    function lookUp(thumbnail: typeof thumbnailRow | null): void {
      mockGetUpload.mockImplementation((async (id: string) => (id === THUMBNAIL_ID ? thumbnail : (await mockGetUploadDefault()))) as never);
    }

    async function mockGetUploadDefault() {
      return {
        id: 'upload-1',
        user_id: 'user-1',
        storage_path: 'user-1/direct-uploads/upload-1.mp4',
        declared_content_type: 'video/mp4',
        detected_content_type: 'video/mp4',
        status: 'ready',
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      };
    }

    function publishedContext(): { thumbnail: unknown; input: { thumbnailUploadId?: string } } {
      return mockPublishHeldMedia.mock.calls[0]?.[0] as { thumbnail: unknown; input: { thumbnailUploadId?: string } };
    }

    beforeEach(() => {
      mockThumbnailOpen.mockReset();
    });

    afterEach(() => {
      mockGetUpload.mockImplementation((async () => mockGetUploadDefault()) as never);
    });

    it('hands the stored thumbnail bytes to the publish', async () => {
      lookUp(thumbnailRow);
      mockThumbnailOpen.mockResolvedValue({ blob: new Blob([JPEG]), release: async () => undefined });
      const { client } = mockServiceClient();

      const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: { ...awaitingSlot, thumbnail_upload_id: THUMBNAIL_ID }, route: ROUTE });

      expect(response.status).toBe(200);
      expect(mockThumbnailOpen).toHaveBeenCalledWith(thumbnailRow.storage_path, 2 * 1024 * 1024);
      const ctx = publishedContext();
      expect(ctx.input.thumbnailUploadId).toBe(THUMBNAIL_ID);
      expect(ctx.thumbnail).toMatchObject({ contentType: 'image/jpeg' });
      expect((ctx.thumbnail as { buffer: Buffer }).buffer.equals(Buffer.from(JPEG))).toBe(true);
    });

    it('reads no thumbnail for a slot that has none', async () => {
      const { client } = mockServiceClient();

      await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: awaitingSlot, route: ROUTE });

      expect(mockThumbnailOpen).not.toHaveBeenCalled();
      expect(publishedContext().thumbnail).toBeNull();
      expect(publishedContext().input.thumbnailUploadId).toBeUndefined();
    });

    it('still publishes the video and logs when the thumbnail upload is gone', async () => {
      lookUp(null);
      const { client } = mockServiceClient();

      const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: { ...awaitingSlot, thumbnail_upload_id: THUMBNAIL_ID }, route: ROUTE });

      expect(response.status).toBe(200);
      expect(publishedContext().thumbnail).toBeNull();
      expect(logger.warn).toHaveBeenCalledWith('[api/schedule/slots] held slot thumbnail could not be read, publishing without it', {
        slotId: 'slot-1',
        userId: USER_ID,
        reason: 'Thumbnail upload not found.',
      });
    });

    it('still publishes the video and logs when the thumbnail file is not the declared image', async () => {
      lookUp(thumbnailRow);
      mockThumbnailOpen.mockResolvedValue({ blob: new Blob([new Uint8Array([1, 2, 3])]), release: async () => undefined });
      const { client } = mockServiceClient();

      const response = await publishHeldSlot({ request: request(), serviceClient: client as never, userId: USER_ID, slot: { ...awaitingSlot, thumbnail_upload_id: THUMBNAIL_ID }, route: ROUTE });

      expect(response.status).toBe(200);
      expect(publishedContext().thumbnail).toBeNull();
      expect(logger.warn).toHaveBeenCalledWith(
        '[api/schedule/slots] held slot thumbnail could not be read, publishing without it',
        expect.objectContaining({ slotId: 'slot-1' }),
      );
    });
  });
});
