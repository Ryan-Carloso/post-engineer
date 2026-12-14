import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());
import { NextResponse } from 'next/server';

vi.mock('@/lib/access', () => ({ assertAccessActive: vi.fn(async () => null) }));
vi.mock('@/lib/publisher/owner-mail', () => ({ mailApprovalWaiting: vi.fn(async () => undefined) }));
vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(async () => null),
  RATE_LIMITS: { publishExisting: {} },
}));
vi.mock('@/lib/posthog-server', () => ({
  getPostHogServer: vi.fn(() => ({ capture: vi.fn(), captureAs: vi.fn() })),
}));
vi.mock('@/lib/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    generateLogId: vi.fn(() => 'log-1'),
    logUploadStart: vi.fn(),
    logUploadSuccess: vi.fn(),
    logUploadError: vi.fn(),
  },
}));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/creation-totals', () => ({
  attachCreationTotal: vi.fn(async () => undefined),
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/dispatch/dispatch', () => ({
  syncSlotDispatch: vi.fn(async () => 'scheduled'),
  syncSlotsDispatch: vi.fn(async () => []),
}));
vi.mock('@/lib/native/seed-wiring', () => ({
  seedNativeSlot: vi.fn(async () => 'seeded'),
  seedNativeSlots: vi.fn(async () => ['seeded']),
}));
vi.mock('@/lib/videos/upload-storage', () => ({ createVideoUploadStorage: vi.fn() }));
vi.mock('@/lib/videos/signed-upload', () => {
  class VideoUploadError extends Error {
    constructor(
      message: string,
      public readonly status: number,
      public readonly code: string,
    ) {
      super(message);
      this.name = 'VideoUploadError';
    }
  }
  return {
    VideoUploadError,
    assertUploadFitsProviders: vi.fn(),
    claimUploadForPublish: vi.fn(),
    createSupabaseVideoUploadStore: vi.fn(),
    signedUploadKindOf: (row: { storage_path: string }) => (row.storage_path.split('/')[1] === 'persona-photos' ? 'persona_photo' : 'media'),
  };
});
vi.mock('@/lib/videos/publish-uploaded', () => ({
  dispatchPublish: vi.fn(async (provider: string, _form: FormData, _userId: string, _logId: string, _startTime: number) => ({
    success: true,
    provider,
    results: [{ accountId: 'acc-1', success: true, videoId: 'vid-1' }],
    logId: 'log-1',
  })),
}));
vi.mock('@/lib/upload/handlers', () => ({
  buildUploadErrorResponse: vi.fn(
    (error: unknown) =>
      NextResponse.json({ success: false, error: error instanceof Error ? error.message : 'failed' }, { status: 500 }),
  ),
}));

import { POST } from '../route';
import { attachCreationTotal } from '@/lib/creation-totals';
import { syncSlotDispatch, syncSlotsDispatch } from '@/lib/dispatch/dispatch';
import { seedNativeSlot, seedNativeSlots } from '@/lib/native/seed-wiring';
import { logger } from '@/lib/logger';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit } from '@/lib/rate-limit';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import {
  VideoUploadError,
  assertUploadFitsProviders,
  claimUploadForPublish,
  createSupabaseVideoUploadStore,
  type VideoUploadContentType,
  type VideoUploadRow,
} from '@/lib/videos/signed-upload';
import { dispatchPublish } from '@/lib/videos/publish-uploaded';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';
import { putR2Object } from '@/lib/storage/r2-objects';
import type { SocialProvider } from '@/lib/providers/registry';
import { deterministicUuid } from '@/lib/idempotency';
import { assertAccessActive } from '@/lib/access';
import { mailApprovalWaiting } from '@/lib/publisher/owner-mail';

const USER_ID = 'user-uuid-1';
const UPLOAD_ID = '22222222-2222-4222-8222-222222222222';
const PERSONA_ID = '33333333-3333-4333-8333-333333333333';

const DEFAULT_FIRST_COMMENT = 'Link in bio';

function jsonRequest(body: unknown): Request {
  return new Request('https://post-engineer.com/api/media/publish-existing', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(withDefaults(body)),
  });
}

function withDefaults(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  const record = body as Record<string, unknown>;
  return {
    ...('personaId' in record ? {} : { personaId: PERSONA_ID }),
    ...('firstComment' in record ? {} : { firstComment: DEFAULT_FIRST_COMMENT }),
    ...record,
  };
}

function futurePublishAt(hoursAhead: number): string {
  const at = new Date(Date.now() + hoursAhead * 60 * 60 * 1000);
  at.setUTCSeconds(0, 0);
  return at.toISOString();
}

interface FakeConfig {
  personaRow?: Record<string, unknown> | null;
  personaRows?: Record<string, unknown>[];
  personaReads?: { data: unknown; error: unknown }[];
  socialRows?: Record<string, unknown>[];
  boundRows?: Record<string, unknown>[];
  existingSchedule?: Record<string, unknown> | null;
  existingSlots?: Record<string, unknown>[];
  scheduleInsertError?: unknown;
  storageRemoveError?: unknown;
  raceWinner?: boolean;
  slotInsertError?: unknown;
  slotInsertRows?: Record<string, unknown>[];
  uploadRow?: Record<string, unknown> | null;
  liveUploadSlots?: Record<string, unknown>[];
  thumbnailSlots?: Record<string, unknown>[];
  liveUploadSlotsError?: unknown;
  ledgerClaims?: Record<string, Record<string, unknown>>;
  ledgerClaimError?: unknown;
}

function insertedSlotRows(
  config: FakeConfig,
  selectedColumns: string[] | null,
): { data: unknown; error: unknown } {
  const inserted = config.slotInsertRows ?? [{ id: 'slot-1', slot_at: '2026-11-20T18:00:00Z', title: 'Ready video' }];
  if (selectedColumns === null) return { data: inserted, error: config.slotInsertError ?? null };
  const data = inserted.map((row) =>
    Object.fromEntries(selectedColumns.filter((column) => column in row).map((column) => [column, row[column]])),
  );
  return { data, error: config.slotInsertError ?? null };
}

function scalarRead(table: string, config: FakeConfig, scheduleInsertAttempts: number): { data: unknown; error: unknown } | null {
  if (table === 'persona_pipelines') return { data: graphHoldsPublish ? GATE_GRAPH : null, error: null };
  if (table !== 'schedules') return null;
  const visible = !config.raceWinner || scheduleInsertAttempts > 0;
  return { data: visible ? (config.existingSchedule ?? null) : null, error: null };
}

function fakeSupabase(config: FakeConfig = {}) {
  const insertedSchedules: Record<string, unknown>[] = [];
  const insertedSlots: Record<string, unknown>[] = [];
  const updatedUploads: Array<{ id: string; patch: Record<string, unknown> }> = [];
  const removedPaths: string[] = [];
  const uploadedPaths: string[] = [];
  let scheduleInsertAttempts = 0;
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });
    if (fn === 'claim_publish_ledger') {
      if (config.ledgerClaimError !== undefined) return { data: null, error: config.ledgerClaimError };
      const accountId = String(args.p_account_id);
      return { data: config.ledgerClaims?.[accountId] ?? { outcome: 'claimed' }, error: null };
    }
    return { data: true, error: null };
  });
  vi.mocked(putR2Object).mockImplementation(async (key: string) => {
    uploadedPaths.push(key.replace(/^uploads\//, ''));
  });
  const storageRemove = vi.fn(async (paths: string[]) => {
    removedPaths.push(...paths);
    if (config.storageRemoveError !== undefined) throw config.storageRemoveError;
    return { error: null };
  });

  class Query {
    private table: string;
    private op: 'select' | 'insert' | 'delete' | 'update' = 'select';
    private liveUploadRead = false;
    private thumbnailRead = false;
    private selectedColumns: string[] | null = null;

    constructor(table: string) {
      this.table = table;
    }

    select(columns?: string): this {
      this.selectedColumns =
        typeof columns === 'string' ? columns.split(',').map((column) => column.trim()) : null;
      return this;
    }

    eq(column?: string): this {
      if (column === 'thumbnail_upload_id') this.thumbnailRead = true;
      return this;
    }

    in(): this {
      return this;
    }

    neq(): this {
      this.liveUploadRead = true;
      return this;
    }

    order(): this {
      return this;
    }

    limit(): this {
      return this;
    }

    insert(values: unknown): this {
      this.op = 'insert';
      if (this.table === 'schedules') {
        insertedSchedules.push(values as Record<string, unknown>);
        scheduleInsertAttempts += 1;
      }
      if (this.table === 'scheduled_posts') insertedSlots.push(...(values as Record<string, unknown>[]));
      return this;
    }

    update(_values: unknown): this {
      this.op = 'update';
      return this;
    }

    delete(): this {
      this.op = 'delete';
      return this;
    }

    async maybeSingle(): Promise<{ data: unknown; error: unknown }> {
      if (this.table === 'personas') {
        const next = config.personaReads?.shift();
        if (next !== undefined) return next;
        return { data: config.personaRow === undefined ? { id: PERSONA_ID } : config.personaRow, error: null };
      }
      return scalarRead(this.table, config, scheduleInsertAttempts) ?? { data: null, error: null };
    }

    async single(): Promise<{ data: unknown; error: unknown }> {
      return { data: null, error: null };
    }

    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?: ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): Promise<TResult1 | TResult2> {
      let result: { data: unknown; error: unknown };
      if (this.op === 'insert' && this.table === 'scheduled_posts') {
        result = insertedSlotRows(config, this.selectedColumns);
      } else if (this.op === 'insert') {
        result = { data: null, error: config.scheduleInsertError ?? null };
      } else if (this.table === 'scheduled_posts' && this.thumbnailRead) {
        result = { data: config.thumbnailSlots ?? [], error: null };
      } else if (this.table === 'scheduled_posts' && this.liveUploadRead) {
        result = { data: config.liveUploadSlots ?? [], error: config.liveUploadSlotsError ?? null };
      } else if (this.table === 'scheduled_posts') {
        result = { data: config.existingSlots ?? [], error: null };
      } else if (this.table === 'social_accounts') {
        result = { data: config.socialRows ?? [], error: null };
      } else if (this.table === 'persona_pipelines') {
        result = { data: graphHoldsPublish ? [GATE_GRAPH] : [], error: null };
      } else if (this.table === 'personas') {
        result = { data: config.personaRows ?? [], error: null };
      } else if (this.table === 'persona_default_accounts') {
        result = { data: config.boundRows ?? config.socialRows ?? [], error: null };
      } else {
        result = { data: null, error: null };
      }
      return Promise.resolve(result).then(onfulfilled, onrejected);
    }
  }

  const client = {
    from: vi.fn((table: string) => new Query(table)),
    rpc,
    __rpcCalls: rpcCalls,
    storage: { from: vi.fn(() => ({ remove: storageRemove })) },
    __insertedSchedules: insertedSchedules,
    __insertedSlots: insertedSlots,
    __updatedUploads: updatedUploads,
    __removedPaths: removedPaths,
    __uploadedPaths: uploadedPaths,
  };
  return client;
}

const GATE_GRAPH = {
  nodes: [
    { id: 'ideas', type: 'ideas' },
    { id: 'gate', type: 'human_approval' },
    { id: 'schedule', type: 'schedule' },
  ],
  edges: [
    { source: 'ideas', target: 'gate', kind: 'forward' },
    { source: 'gate', target: 'schedule', kind: 'forward' },
  ],
};

let graphHoldsPublish = false;

function authAs(personaIds?: string[] | null, isApiKey = false, holdsAtGate = false): void {
  graphHoldsPublish = holdsAtGate;
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', personaIds, isApiKey, keyId: 'key-1' },
    error: null,
  } as never);
}

function mockUploadStore(config: FakeConfig): {
  store: { getUpload: ReturnType<typeof vi.fn>; updateUpload: ReturnType<typeof vi.fn> };
  storage: { open: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> };
} {
  const store = {
    getUpload: vi.fn(async () => config.uploadRow ?? null),
    updateUpload: vi.fn(async (_id: string, _expected: string, _patch: Record<string, unknown>) => {
      return true;
    }),
  };
  vi.mocked(createSupabaseVideoUploadStore).mockReturnValue(store as never);
  vi.mocked(claimUploadForPublish).mockImplementation(async (_store, _storage, _userId, _uploadId, _now) => {
    if (config.uploadRow === null || config.uploadRow === undefined) {
      throw new VideoUploadError('Video upload not found.', 404, 'VIDEO_UPLOAD_NOT_FOUND');
    }
    return {
      row: config.uploadRow as unknown as VideoUploadRow,
      media: new Blob([new Uint8Array([1, 2, 3])]),
      release: vi.fn(async () => undefined),
      contentType: ((config.uploadRow.declared_content_type as string) ?? 'video/mp4') as VideoUploadContentType,
    };
  });
  const storage = {
    open: vi.fn(async (_path: string) => ({
      blob: new Blob([new Uint8Array([1, 2, 3])]),
      release: vi.fn(async () => undefined),
    })),
    remove: vi.fn(async () => ({ error: null })),
  };
  vi.mocked(createVideoUploadStorage).mockReturnValue(storage as never);
  return { store, storage };
}

function uploadRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: UPLOAD_ID,
    user_id: USER_ID,
    storage_path: `${USER_ID}/direct-uploads/${UPLOAD_ID}.mp4`,
    declared_content_type: 'video/mp4',
    detected_content_type: 'video/mp4',
    size_bytes: 3,
    status: 'ready',
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    created_at: '2026-11-14T11:00:00Z',
    consumed_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(applyRateLimit).mockResolvedValue(null);
  mockUploadStore({ uploadRow: uploadRow() });
  authAs();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('POST /api/media/publish-existing', () => {
  it('answers 400 naming personaId and creates nothing when personaId is missing', async () => {
    const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const response = await POST(new Request('https://post-engineer.com/api/media/publish-existing', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        firstComment: DEFAULT_FIRST_COMMENT,
      }),
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ field: 'personaId' });
    expect(client.__insertedSchedules).toHaveLength(0);
    expect(client.__insertedSlots).toHaveLength(0);
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it('publishes a ready upload ASAP, claiming it once for all providers', async () => {
    const client = fakeSupabase({
      socialRows: [
        { provider: 'youtube', provider_account_id: 'UC1' },
        { provider: 'instagram', provider_account_id: 'ig-1' },
      ],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const { storage } = mockUploadStore({ uploadRow: uploadRow() });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: {
          mode: 'asap',
          providers: ['youtube', 'instagram'],
          accounts: { youtube: ['UC1'], instagram: ['ig-1'] },
        },
        tags: ['ready'],
        privacyStatus: 'public',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(vi.mocked(dispatchPublish)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(claimUploadForPublish)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(claimUploadForPublish).mock.calls[0]?.[5]).toEqual(['youtube', 'instagram']);
    expect(storage.remove).toHaveBeenCalledWith([`${USER_ID}/direct-uploads/${UPLOAD_ID}.mp4`]);
    expect(client.__insertedSlots).toHaveLength(0);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it('refuses an image upload for a video-only network before claiming it (400 IMAGE_PROVIDER_UNSUPPORTED)', async () => {
    const client = fakeSupabase({ socialRows: [{ provider: 'rumble', provider_account_id: 'rb-1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const imageRow = uploadRow({ declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' });
    mockUploadStore({ uploadRow: imageRow });
    vi.mocked(assertUploadFitsProviders).mockImplementationOnce(() => {
      throw new VideoUploadError('This upload is an image: rumble publishes video only.', 400, 'IMAGE_PROVIDER_UNSUPPORTED');
    });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Photo',
        description: 'A photo.',
        publishing: { mode: 'asap', providers: ['rumble'], accounts: { rumble: ['rb-1'] } },
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('IMAGE_PROVIDER_UNSUPPORTED');
    expect(vi.mocked(assertUploadFitsProviders)).toHaveBeenCalledWith(imageRow, ['rumble']);
    expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it('keeps the first provider result when a later provider dispatch throws', async () => {
    const client = fakeSupabase({
      socialRows: [
        { provider: 'youtube', provider_account_id: 'UC1' },
        { provider: 'instagram', provider_account_id: 'ig-1' },
      ],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const { storage } = mockUploadStore({ uploadRow: uploadRow() });
    const dispatch = vi.mocked(dispatchPublish);
    const originalImplementation = dispatch.getMockImplementation();
    dispatch.mockImplementation(async (provider: SocialProvider, _form: FormData, _userId: string, _logId: string, _startTime: number) => {
      if (provider === 'instagram') throw new Error('instagram down');
      return {
        success: true,
        provider,
        results: [{ accountId: 'UC1', success: true, videoId: 'vid-1' }],
        logId: 'log-1',
      };
    });
    try {
      const response = await POST(
        jsonRequest({
          media: { kind: 'upload', uploadId: UPLOAD_ID },
          title: 'Ready video',
          description: 'Edited outside.',
          publishing: {
            mode: 'asap',
            providers: ['youtube', 'instagram'],
            accounts: { youtube: ['UC1'], instagram: ['ig-1'] },
          },
          tags: ['ready'],
          privacyStatus: 'public',
        }),
      );
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.success).toBe(false);
      expect(body.mode).toBe('asap');
      expect(body.publishes).toHaveLength(2);
      expect(body.publishes[0]).toMatchObject({ provider: 'youtube', success: true });
      expect(body.publishes[1]).toEqual({
        provider: 'instagram',
        success: false,
        results: [{ accountId: 'ig-1', success: false, error: 'instagram down', errorCode: 'transient' }],
      });
      expect(storage.remove).toHaveBeenCalledWith([`${USER_ID}/direct-uploads/${UPLOAD_ID}.mp4`]);
    } finally {
      if (originalImplementation !== undefined) {
        dispatch.mockImplementation(originalImplementation);
      }
    }
  });

  it('refuses an inline base64 image and names the signed upload flow', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue(fakeSupabase({ socialRows: [{ provider: 'instagram', provider_account_id: 'ig-1' }] }) as never);
    const response = await POST(
      jsonRequest({
        media: { kind: 'image', imageData: 'AAAA', contentType: 'image/jpeg' },
        title: 'Sunset photo',
        description: 'Edited photo.',
        publishing: { mode: 'asap', providers: ['instagram'], accounts: { instagram: ['ig-1'] } },
      }),
    );
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('POST /api/videos/upload-url');
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it('publishes an uploaded image ASAP to instagram through the image handler', async () => {
    const client = fakeSupabase({
      socialRows: [{ provider: 'instagram', provider_account_id: 'ig-1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow({ declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' }) });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Sunset photo',
        description: 'Edited photo.',
        publishing: { mode: 'asap', providers: ['instagram'], accounts: { instagram: ['ig-1'] } },
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(vi.mocked(dispatchPublish)).toHaveBeenCalledTimes(1);
    const [provider, form] = vi.mocked(dispatchPublish).mock.calls[0] ?? [];
    expect(provider).toBe('instagram');
    expect(form?.get('storedMediaKind')).toBe('image');
    expect(form?.get('storedMediaPath')).toBe(`${USER_ID}/direct-uploads/${UPLOAD_ID}.mp4`);
    expect(form?.get('caption')).toBe('Edited photo.');
  });

  it('publishes an uploaded image ASAP to several image networks: each form carries it', async () => {
    const client = fakeSupabase({
      socialRows: [
        { provider: 'instagram', provider_account_id: 'ig-1' },
        { provider: 'bluesky', provider_account_id: 'did:plc:a' },
        { provider: 'threads', provider_account_id: 'th-1' },
      ],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow({ declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' }) });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Sunset photo',
        description: 'Edited photo.',
        publishing: {
          mode: 'asap',
          providers: ['instagram', 'bluesky', 'threads'],
          accounts: { instagram: ['ig-1'], bluesky: ['did:plc:a'], threads: ['th-1'] },
        },
      }),
    );
    expect(response.status).toBe(200);
    const calls = vi.mocked(dispatchPublish).mock.calls;
    expect(calls.map(([provider]) => provider)).toEqual(['instagram', 'bluesky', 'threads']);
    for (const [provider, form] of calls) {
      if (provider === 'bluesky') {
        expect((form.get('video') as File).type).toBe('image/jpeg');
      } else {
        expect(form.get('storedMediaKind')).toBe('image');
      }
    }
  });

  it('reports a throwing image dispatch as a per-account failure instead of a 500', async () => {
    const client = fakeSupabase({
      socialRows: [{ provider: 'instagram', provider_account_id: 'ig-1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow({ declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' }) });
    const dispatch = vi.mocked(dispatchPublish);
    const originalImplementation = dispatch.getMockImplementation();
    dispatch.mockRejectedValue(new Error('instagram down'));
    try {
      const response = await POST(
        jsonRequest({
          media: { kind: 'upload', uploadId: UPLOAD_ID },
          title: 'Sunset photo',
          description: 'Edited photo.',
          publishing: { mode: 'asap', providers: ['instagram'], accounts: { instagram: ['ig-1'] } },
        }),
      );
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.success).toBe(false);
      expect(body.mode).toBe('asap');
      expect(body.publishes).toEqual([
        {
          provider: 'instagram',
          success: false,
          results: [{ accountId: 'ig-1', success: false, error: 'instagram down', errorCode: 'transient' }],
        },
      ]);
    } finally {
      if (originalImplementation !== undefined) {
        dispatch.mockImplementation(originalImplementation);
      }
    }
  });

  it('reports an all-failed handler result as a failed publish instead of trusting the handler flag', async () => {
    const client = fakeSupabase({
      socialRows: [{ provider: 'instagram', provider_account_id: 'ig-1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow({ declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' }) });
    const dispatch = vi.mocked(dispatchPublish);
    const originalImplementation = dispatch.getMockImplementation();
    dispatch.mockResolvedValue({
      success: true,
      provider: 'instagram',
      results: [{ accountId: 'ig-1', success: false, error: 'token revoked' }],
      logId: 'log-1',
    });
    try {
      const response = await POST(
        jsonRequest({
          media: { kind: 'upload', uploadId: UPLOAD_ID },
          title: 'Sunset photo',
          description: 'Edited photo.',
          publishing: { mode: 'asap', providers: ['instagram'], accounts: { instagram: ['ig-1'] } },
        }),
      );
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.success).toBe(false);
      expect(body.publishes).toEqual([
        {
          provider: 'instagram',
          success: false,
          results: [{ accountId: 'ig-1', success: false, error: 'token revoked' }],
        },
      ]);
    } finally {
      if (originalImplementation !== undefined) {
        dispatch.mockImplementation(originalImplementation);
      }
    }
  });

  it('schedules a dead account and returns account_needs_reconnect', async () => {
    const publishAt = futurePublishAt(48);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1', needs_reconnect: true }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Porto walk',
        description: 'Walking the riverside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
        idempotencyKey: 'key-dead',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.mode).toBe('scheduled');
    expect(body.warnings).toEqual([
      { code: 'account_needs_reconnect', accounts: [{ provider: 'youtube', accountId: 'UC1' }] },
    ]);
    expect(client.__insertedSchedules).toHaveLength(1);
    expect(attachCreationTotal).toHaveBeenCalledWith(
      response,
      client,
      'scheduled_posts',
      'posts_total',
      USER_ID,
      1,
    );
  });

  it('schedules a ready upload, holding the row until the slot time', async () => {
    const publishAt = futurePublishAt(48);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const { store } = mockUploadStore({ uploadRow: uploadRow() });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'key-2',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    const slot = client.__insertedSlots[0] as Record<string, unknown>;
    expect(slot.status).toBe('ready');
    expect(slot).not.toHaveProperty('task_id');
    expect(slot.media_kind).toBe('upload');
    expect(slot.media_ref).toBe(UPLOAD_ID);
    expect(slot.media_content_type).toBe('video/mp4');
    expect(store.updateUpload).toHaveBeenCalledWith(
      UPLOAD_ID,
      'ready',
      expect.objectContaining({ expires_at: expect.any(String) }),
    );
    expect(syncSlotsDispatch).toHaveBeenCalledWith(['slot-1']);
  });

  it('seeds the native upload step of a scheduled slot before the alarm', async () => {
    const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt: futurePublishAt(48), timezone: 'UTC' },
        },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'seed-scheduled-key',
      }),
    );

    expect(response.status).toBe(200);
    const seed = vi.mocked(seedNativeSlots);
    expect(seed).toHaveBeenCalledWith(['slot-1']);
    expect(seed.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(syncSlotsDispatch).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('answers 400 and creates nothing when a scheduled youtube title derives zero tags', async () => {
    const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });
    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: '!!!',
        description: 'Edited outside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt: futurePublishAt(48), timezone: 'UTC' },
        },
        idempotencyKey: 'key-zero-tags',
      }),
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, code: 'VALIDATION_FAILED', field: 'tags' });
    expect(body.error).toContain('at least one tag');
    expect(client.__insertedSchedules).toEqual([]);
    expect(client.__insertedSlots).toEqual([]);
    expect(claimUploadForPublish).not.toHaveBeenCalled();
  });

  it('stores the first comment on the scheduled slot', async () => {
    const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt: futurePublishAt(48), timezone: 'UTC' },
        },
        tags: ['ready'],
        privacyStatus: 'public',
        firstComment: '  Link in bio  ',
        idempotencyKey: 'key-comment',
      }),
    );
    expect(response.status).toBe(200);
    expect((client.__insertedSlots[0] as Record<string, unknown>).first_comment).toBe('Link in bio');
  });

  it('stores no first comment when the networks take none', async () => {
    const client = fakeSupabase({ socialRows: [{ provider: 'pinterest', provider_account_id: 'p1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });
    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: {
          mode: 'scheduled',
          providers: ['pinterest'],
          accounts: { pinterest: ['p1'] },
          schedule: { publishAt: futurePublishAt(48), timezone: 'UTC' },
          pinterestBoardId: 'b1',
        },
        privacyStatus: 'public',
        firstComment: null,
        idempotencyKey: 'key-no-comment',
      }),
    );
    expect(response.status).toBe(200);
    expect((client.__insertedSlots[0] as Record<string, unknown>).first_comment).toBeNull();
  });

  it.each(['youtube', 'instagram', 'bluesky', 'linkedin', 'threads', 'telegram'] as const)(
    'answers 400 naming firstComment when %s is selected without one',
    async (provider) => {
      const response = await POST(
        jsonRequest({
          media: { kind: 'upload', uploadId: UPLOAD_ID },
          title: 'Ready video',
          description: 'Edited outside.',
          publishing: { mode: 'asap', providers: [provider], accounts: { [provider]: ['account-1'] } },
          tags: ['ready'],
          privacyStatus: 'public',
          firstComment: '   ',
        }),
      );
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(body)).toContain('firstComment');
      expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
      expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
    },
  );

  it.each([
    { provider: 'pinterest', account: 'p1', extra: { pinterestBoardId: 'b1' } },
    { provider: '3speak', account: 'sp-1', extra: {} },
    { provider: 'rumble', account: 'rb-1', extra: {} },
    { provider: 'fanvue', account: 'fv-1', extra: {} },
    { provider: 'facebook', account: 'fb-1', extra: {} },
  ] as const)('publishes to $provider without a first comment', async ({ provider, account, extra }) => {
    const client = fakeSupabase({ socialRows: [{ provider, provider_account_id: account }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: { mode: 'asap', providers: [provider], accounts: { [provider]: [account] }, ...extra },
        tags: ['ready'],
        privacyStatus: 'public',
      }),
    );

    expect(response.status).toBe(200);
    expect((await response.json()).success).toBe(true);
    expect(vi.mocked(dispatchPublish)).toHaveBeenCalledTimes(1);
  });

  it('answers 400 for an over-length first comment before touching the upload', async () => {
    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        firstComment: 'x'.repeat(1001),
      }),
    );
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('firstComment');
    expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it('sends the first comment to the handler form of an ASAP publish', async () => {
    const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }, { provider: 'pinterest', provider_account_id: 'p1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });
    await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        firstComment: 'Link in bio',
      }),
    );
    const form = vi.mocked(dispatchPublish).mock.calls[0]?.[1] as FormData;
    expect(form.get('firstComment')).toBe('Link in bio');
  });

  it('denies a persona outside the key scope before staging media', async () => {
    const publishAt = futurePublishAt(48);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });
    authAs(['99999999-9999-4999-8999-999999999999'], true, false);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Held video',
        description: 'Edited outside.',
        personaId: PERSONA_ID,
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'key-persona-denied',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body.success).toBe(false);
    expect(body.error).toContain('This API key cannot access the selected persona.');
    expect(body.code).toBe('PERSONA_SCOPE_DENIED');
    expect(client.__insertedSlots).toHaveLength(0);
  });

  it('denies a scoped key omitting personaId for an account bound outside its scope', async () => {
    const publishAt = futurePublishAt(48);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      personaRows: [{ id: PERSONA_ID }],
      boundRows: [{ persona_id: PERSONA_ID, provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });
    authAs(['99999999-9999-4999-8999-999999999999'], true, false);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Held video',
        description: 'Edited outside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'key-persona-omitted',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body.code).toBe('PERSONA_SCOPE_DENIED');
    expect(client.__insertedSlots).toHaveLength(0);
  });

  it('denies an allowed personaId with an account bound to a different persona', async () => {
    const publishAt = futurePublishAt(48);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      personaRows: [{ id: PERSONA_ID }, { id: '99999999-9999-4999-8999-999999999999' }],
      boundRows: [{ persona_id: '99999999-9999-4999-8999-999999999999', provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });
    authAs([PERSONA_ID], true, false);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Held video',
        description: 'Edited outside.',
        personaId: PERSONA_ID,
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'key-persona-account-mismatch',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body.code).toBe('PERSONA_SCOPE_DENIED');
    expect(body.personaId).toBe('99999999-9999-4999-8999-999999999999');
    expect(client.__insertedSlots).toHaveLength(0);
  });

  it('denies an approval key scoped to no persona', async () => {
    const publishAt = futurePublishAt(48);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });
    authAs([], true, true);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Held video',
        description: 'Edited outside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'key-empty-approval',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body.code).toBe('PERSONA_SCOPE_DENIED');
    expect(client.__insertedSlots).toHaveLength(0);
  });

  it('schedules an approval-key upload as awaiting_approval instead of ready', async () => {
    const publishAt = futurePublishAt(48);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      slotInsertRows: [{ id: 'slot-1', slot_at: publishAt, title: 'Held video', status: 'awaiting_approval' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });
    authAs(null, true, true);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Held video',
        description: 'Edited outside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'key-approval',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.slots[0].status).toBe('awaiting_approval');
    const slot = client.__insertedSlots[0] as Record<string, unknown>;
    expect(slot.status).toBe('awaiting_approval');
    expect(mailApprovalWaiting).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ id: 'slot-1', slot_at: publishAt }),
      'Held video',
    );
  });

  it('creates an awaiting_approval holding slot for an approval-key ASAP upload instead of publishing inline', async () => {
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const { store } = mockUploadStore({ uploadRow: uploadRow() });
    authAs(null, true, true);

    const before = Date.now();
    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Hold video',
        description: 'Approve it later.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'hold-key-1',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.mode).toBe('asap');
    expect(body.approvalRequired).toBe(true);
    expect(body.slot).toMatchObject({ id: 'slot-1', status: 'awaiting_approval' });
    expect(body.slot.slotAt).toEqual(expect.any(String));
    expect(client.__insertedSchedules).toHaveLength(1);
    const insertedSchedule = client.__insertedSchedules[0] ?? {};
    expect(insertedSchedule.publish_mode).toBe('asap');
    const insertedTimes = insertedSchedule.times as string[];
    expect(insertedTimes).toHaveLength(1);
    const insertedSlot = client.__insertedSlots[0] ?? {};
    expect(insertedSlot.status).toBe('awaiting_approval');
    expect(insertedSlot.media_kind).toBe('upload');
    expect(insertedSlot.media_ref).toBe(UPLOAD_ID);
    expect(insertedTimes[0]).toBe(String(insertedSlot.slot_at).slice(11, 16));
    expect(store.updateUpload).toHaveBeenCalledWith(UPLOAD_ID, 'ready', {
      expires_at: expect.any(String),
    });
    const heldAt = Date.parse(
      (vi.mocked(store.updateUpload).mock.calls.at(-1)?.[2] as { expires_at: string }).expires_at,
    );
    expect(heldAt).toBeGreaterThanOrEqual(before + 24 * 60 * 60 * 1000);
    expect(heldAt).toBeLessThanOrEqual(Date.now() + 24 * 60 * 60 * 1000);
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
    expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
    expect(client.__rpcCalls).toHaveLength(0);
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
  });

  it('queues an ASAP upload as a ready slot due now in wakeup mode instead of publishing inline', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const { store } = mockUploadStore({ uploadRow: uploadRow() });

    const before = Date.now();
    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Queued video',
        description: 'Publishes in the background.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'queue-key-1',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      mode: 'asap',
      status: 'queued',
      approvalRequired: false,
      slot: { id: 'slot-1', status: 'ready' },
    });
    expect(body).not.toHaveProperty('replayed');
    const insertedSchedule = client.__insertedSchedules[0] ?? {};
    expect(insertedSchedule.publish_mode).toBe('asap');
    const insertedSlot = client.__insertedSlots[0] ?? {};
    expect(insertedSlot.status).toBe('ready');
    expect(Date.parse(String(insertedSlot.slot_at))).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(String(insertedSlot.slot_at))).toBeLessThanOrEqual(Date.now());
    expect(store.updateUpload).toHaveBeenCalledWith(UPLOAD_ID, 'ready', {
      expires_at: expect.any(String),
    });
    const heldAt = Date.parse(
      (vi.mocked(store.updateUpload).mock.calls.at(-1)?.[2] as { expires_at: string }).expires_at,
    );
    expect(heldAt).toBeGreaterThanOrEqual(before + 24 * 60 * 60 * 1000);
    expect(heldAt).toBeLessThanOrEqual(Date.now() + 24 * 60 * 60 * 1000);
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
    expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
    expect(client.__rpcCalls).toHaveLength(0);
  });

  it('seeds the native upload step of a queued ASAP slot before the alarm', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Queued video',
        description: 'Publishes in the background.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'queue-seed-key',
      }),
    );

    expect(response.status).toBe(200);
    const seed = vi.mocked(seedNativeSlot);
    expect(seed).toHaveBeenCalledWith('slot-1');
    expect(seed.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(syncSlotDispatch).mock.invocationCallOrder[0] ?? 0);
  });

  it('does not seed the native upload step of an ASAP hold that waits for approval', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: uploadRow() });
    authAs(null, true, true);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Held video',
        description: 'Waits for the owner.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'hold-seed-key',
      }),
    );

    expect(response.status).toBe(200);
    expect((await response.json()) as { approvalRequired: boolean }).toMatchObject({ approvalRequired: true });
    expect(seedNativeSlot).not.toHaveBeenCalled();
    expect(syncSlotDispatch).toHaveBeenCalledWith('slot-1');
  });

  it('replays a queued ASAP publish in wakeup mode with the same idempotency key', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    const scheduleId = deterministicUuid('publish-existing/v1', `${USER_ID}:queue-key-2`);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      existingSchedule: { id: scheduleId, user_id: USER_ID, publish_mode: 'asap' },
      existingSlots: [
        {
          id: 'slot-9',
          schedule_id: scheduleId,
          user_id: USER_ID,
          title: 'Queued video',
          slot_at: '2026-11-20T18:00:00Z',
          status: 'published',
          media_ref: UPLOAD_ID,
          media_kind: 'upload',
        },
      ],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Queued video',
        description: 'Publishes in the background.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'queue-key-2',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      mode: 'asap',
      status: 'queued',
      approvalRequired: false,
      replayed: true,
      slot: { id: 'slot-9', status: 'published' },
    });
    expect(client.__insertedSlots).toHaveLength(0);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it('replays an approval-key ASAP hold with the same idempotency key', async () => {
    const scheduleId = deterministicUuid('publish-existing/v1', `${USER_ID}:replay-key-2`);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      existingSchedule: { id: scheduleId, user_id: USER_ID, publish_mode: 'asap' },
      existingSlots: [
        {
          id: 'slot-1',
          schedule_id: scheduleId,
          user_id: USER_ID,
          title: 'Hold video',
          slot_at: '2026-11-20T18:00:00Z',
          status: 'awaiting_approval',
          media_ref: UPLOAD_ID,
          media_kind: 'upload',
        },
      ],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    authAs(null, true, true);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Hold video',
        description: 'Approve it later.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'replay-key-2',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      mode: 'asap',
      approvalRequired: true,
      replayed: true,
      slot: { id: 'slot-1', status: 'awaiting_approval' },
    });
    expect(client.__insertedSchedules).toHaveLength(0);
    expect(client.__insertedSlots).toHaveLength(0);
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
    expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
    expect(client.__rpcCalls).toHaveLength(0);
  });

  it('replays a held ASAP slot from stored state after the gate leaves the graph', async () => {
    const scheduleId = deterministicUuid('publish-existing/v1', `${USER_ID}:replay-key-gate-gone`);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      existingSchedule: { id: scheduleId, user_id: USER_ID, publish_mode: 'asap' },
      existingSlots: [
        {
          id: 'slot-1',
          schedule_id: scheduleId,
          user_id: USER_ID,
          title: 'Hold video',
          slot_at: '2026-11-20T18:00:00Z',
          status: 'awaiting_approval',
          media_ref: UPLOAD_ID,
          media_kind: 'upload',
        },
      ],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    authAs(null, true, false);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Hold video',
        description: 'Approve it later.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'replay-key-gate-gone',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      mode: 'asap',
      approvalRequired: true,
      replayed: true,
      slot: { id: 'slot-1', status: 'awaiting_approval' },
    });
    expect(client.__insertedSchedules).toHaveLength(0);
    expect(client.__insertedSlots).toHaveLength(0);
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
    expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
  });

  it('replays an approved ASAP hold without claiming approval is still required', async () => {
    const scheduleId = deterministicUuid('publish-existing/v1', `${USER_ID}:replay-key-approved`);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      existingSchedule: { id: scheduleId, user_id: USER_ID, publish_mode: 'asap' },
      existingSlots: [
        {
          id: 'slot-1',
          schedule_id: scheduleId,
          user_id: USER_ID,
          title: 'Hold video',
          slot_at: '2026-11-20T18:00:00Z',
          status: 'published',
          media_ref: UPLOAD_ID,
          media_kind: 'upload',
        },
      ],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    authAs(null, true, true);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Hold video',
        description: 'Approve it later.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'replay-key-approved',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      mode: 'asap',
      approvalRequired: false,
      replayed: true,
      slot: { id: 'slot-1', status: 'published' },
    });
    expect(client.__insertedSchedules).toHaveLength(0);
    expect(client.__insertedSlots).toHaveLength(0);
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
    expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
    expect(client.__rpcCalls).toHaveLength(0);
  });

  it('holds an approval-key ASAP image upload for the later approval instead of publishing inline', async () => {
    const client = fakeSupabase({
      socialRows: [{ provider: 'instagram', provider_account_id: 'ig-1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    authAs(null, true, true);
    mockUploadStore({ uploadRow: uploadRow({ declared_content_type: 'image/jpeg', detected_content_type: 'image/jpeg' }) });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Hold photo',
        description: 'Approve it later.',
        publishing: { mode: 'asap', providers: ['instagram'], accounts: { instagram: ['ig-1'] } },
        idempotencyKey: 'hold-key-3',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ success: true, mode: 'asap', approvalRequired: true, slot: { status: 'awaiting_approval' } });
    const insertedSlot = client.__insertedSlots[0] ?? {};
    expect(insertedSlot.media_kind).toBe('upload');
    expect(insertedSlot.media_ref).toBe(UPLOAD_ID);
    expect(insertedSlot.media_content_type).toBe('image/jpeg');
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
    expect(client.__rpcCalls).toHaveLength(0);
  });

  it('replays the winner of a schedule primary-key race instead of failing', async () => {
    const publishAt = futurePublishAt(48);
    const scheduleId = deterministicUuid('publish-existing/v1', `${USER_ID}:key-race`);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      existingSchedule: { id: scheduleId },
      existingSlots: [{ id: 'slot-1', slot_at: publishAt, title: 'Porto walk', media_kind: 'upload', media_ref: UPLOAD_ID, status: 'ready' }],
      raceWinner: true,
      scheduleInsertError: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "schedules_pkey"',
      },
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Porto walk',
        description: 'Walking the riverside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
        idempotencyKey: 'key-race',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.replayed).toBe(true);
    expect(body.schedule.id).toBe(scheduleId);
    expect(client.__insertedSlots).toHaveLength(0);
  });

  it('replays a scheduled request with the same idempotency key', async () => {
    const publishAt = futurePublishAt(48);
    const scheduleId = deterministicUuid('publish-existing/v1', `${USER_ID}:key-1`);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      existingSchedule: { id: scheduleId },
      existingSlots: [
        { id: 'slot-1', slot_at: publishAt, title: 'Porto walk', media_kind: 'upload', media_ref: UPLOAD_ID, status: 'ready' },
      ],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Porto walk',
        description: 'Walking the riverside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
        idempotencyKey: 'key-1',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.replayed).toBe(true);
    expect(body.schedule.id).toBe(scheduleId);
    expect(client.__insertedSchedules).toHaveLength(0);
    expect(client.__insertedSlots).toHaveLength(0);
  });

  it('replays an awaiting_approval slot without changing its status', async () => {
    const publishAt = futurePublishAt(48);
    const scheduleId = deterministicUuid('publish-existing/v1', `${USER_ID}:key-held`);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      existingSchedule: { id: scheduleId },
      existingSlots: [
        { id: 'slot-1', slot_at: publishAt, title: 'Held video', media_kind: 'upload', media_ref: UPLOAD_ID, status: 'awaiting_approval' },
      ],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Held video',
        description: 'Walking the riverside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
        idempotencyKey: 'key-held',
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.replayed).toBe(true);
    expect(body.slots[0].status).toBe('awaiting_approval');
    expect(client.__insertedSlots).toHaveLength(0);
  });

  it('answers 404 for an unknown upload id', async () => {
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploadStore({ uploadRow: null });

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
      }),
    );
    expect(response.status).toBe(404);
    const body = await response.json();
    expect(body.code).toBe('VIDEO_UPLOAD_NOT_FOUND');
  });

  it('answers 403 when a scoped key names a persona outside its scope', async () => {
    authAs(['other-persona'], true);
    const client = fakeSupabase();
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Porto walk',
        description: 'Walking the riverside.',
        personaId: PERSONA_ID,
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['porto'],
        privacyStatus: 'public',
      }),
    );
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.code).toBe('PERSONA_SCOPE_DENIED');
  });

  const boundRequest = () =>
    jsonRequest({
      media: { kind: 'upload', uploadId: UPLOAD_ID },
      title: 'Porto walk',
      description: 'Walking the riverside.',
      personaId: PERSONA_ID,
      publishing: { mode: 'asap', providers: ['youtube'] },
      tags: ['porto'],
      privacyStatus: 'public',
    });

  it('answers 404 PERSONA_NOT_FOUND for a persona the caller does not own', async () => {
    const client = fakeSupabase({
      personaRow: null,
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(boundRequest());

    expect(response.status).toBe(404);
    const body = await response.json();
    expect(body.code).toBe('PERSONA_NOT_FOUND');
  });

  it('answers a logged 500 when the first persona read fails', async () => {
    const dbError = { message: 'db down' };
    const client = fakeSupabase({
      personaReads: [{ data: null, error: dbError }],
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(boundRequest());

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(logger.error).toHaveBeenCalledWith('[publish-existing] persona lookup failed', dbError, { userId: USER_ID });
  });

  it('answers 404 PERSONA_NOT_FOUND when the persona is gone by the binding read', async () => {
    const client = fakeSupabase({
      personaReads: [{ data: { id: PERSONA_ID }, error: null }, { data: null, error: null }],
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      boundRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(boundRequest());

    expect(response.status).toBe(404);
    const body = await response.json();
    expect(body.code).toBe('PERSONA_NOT_FOUND');
  });

  it('answers a logged 500 when the binding ownership read fails', async () => {
    const dbError = { message: 'connection reset' };
    const client = fakeSupabase({
      personaReads: [{ data: { id: PERSONA_ID }, error: null }, { data: null, error: dbError }],
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      boundRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(boundRequest());

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(logger.error).toHaveBeenCalledWith(
      '[publish-existing] persona lookup failed',
      expect.objectContaining({ message: 'Failed to load persona: connection reset' }),
      { userId: USER_ID },
    );
  });

  it('answers 400 when a persona has no bound accounts and none are given', async () => {
    const client = fakeSupabase({
      personaRow: { id: PERSONA_ID },
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      boundRows: [],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Porto walk',
        description: 'Walking the riverside.',
        personaId: PERSONA_ID,
        publishing: { mode: 'asap', providers: ['youtube'] },
        tags: ['porto'],
        privacyStatus: 'public',
      }),
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBe('PERSONA_NO_BOUND_ACCOUNTS');
  });

  it('answers 400 for an account that is not bound to the persona', async () => {
    const client = fakeSupabase({
      personaRow: { id: PERSONA_ID },
      socialRows: [
        { provider: 'youtube', provider_account_id: 'UC1' },
        { provider: 'youtube', provider_account_id: 'UC2' },
      ],
      boundRows: [{ provider: 'youtube', provider_account_id: 'UC2' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Porto walk',
        description: 'Walking the riverside.',
        personaId: PERSONA_ID,
        publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
        tags: ['porto'],
        privacyStatus: 'public',
      }),
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBe('ACCOUNT_NOT_BOUND_TO_PERSONA');
  });

  describe('persona ai_label lookup', () => {
    it('labels the form as AI-made when the persona opts in', async () => {
      const client = fakeSupabase({
        personaRow: { id: PERSONA_ID, ai_label: true },
        socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
        boundRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

      const response = await POST(boundRequest());
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.success).toBe(true);
      const form = vi.mocked(dispatchPublish).mock.calls[0]?.[1] as FormData;
      expect(form.get('aiLabel')).toBe('true');
    });

    it('labels the form as not AI-made when the persona opts out', async () => {
      const client = fakeSupabase({
        personaRow: { id: PERSONA_ID, ai_label: false },
        socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
        boundRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

      const response = await POST(boundRequest());
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.success).toBe(true);
      const form = vi.mocked(dispatchPublish).mock.calls[0]?.[1] as FormData;
      expect(form.get('aiLabel')).toBe('false');
    });

    it('answers a logged 500 and releases the publish ledger when the ai_label lookup fails', async () => {
      const dbError = { message: 'db down' };
      const client = fakeSupabase({
        personaReads: [
          { data: { id: PERSONA_ID }, error: null },
          { data: { id: PERSONA_ID }, error: null },
          { data: null, error: dbError },
        ],
        socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
        boundRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

      const response = await POST(
        jsonRequest({
          media: { kind: 'upload', uploadId: UPLOAD_ID },
          title: 'Porto walk',
          description: 'Walking the riverside.',
          personaId: PERSONA_ID,
          publishing: { mode: 'asap', providers: ['youtube'] },
          tags: ['porto'],
          privacyStatus: 'public',
          idempotencyKey: 'ai-label-key',
        }),
      );
      expect(response.status).toBe(500);
      const body = await response.json();
      expect(body.code).toBe('INTERNAL_ERROR');
      expect(logger.error).toHaveBeenCalledWith('[publish-existing] persona ai_label lookup failed', dbError, { userId: USER_ID });
      expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
      const releases = client.__rpcCalls.filter(
        (call) => call.fn === 'record_publish_ledger' && call.args.p_status === 'failed',
      );
      expect(releases).toHaveLength(1);
    });

    it('schedules without the ai_label lookup when the persona read would fail', async () => {
      const publishAt = futurePublishAt(48);
      const dbError = { message: 'db down' };
      const client = fakeSupabase({
        personaReads: [
          { data: { id: PERSONA_ID }, error: null },
          { data: { id: PERSONA_ID }, error: null },
          { data: null, error: dbError },
        ],
        socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
        boundRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

      const response = await POST(
        jsonRequest({
          media: { kind: 'upload', uploadId: UPLOAD_ID },
          title: 'Porto walk',
          description: 'Walking the riverside.',
          personaId: PERSONA_ID,
          publishing: {
            mode: 'scheduled',
            providers: ['youtube'],
            accounts: { youtube: ['UC1'] },
            schedule: { publishAt, timezone: 'UTC' },
          },
          idempotencyKey: 'key-ai-label-scheduled',
        }),
      );
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.mode).toBe('scheduled');
      expect(client.__insertedSchedules).toHaveLength(1);
    });
  });

  it('answers 400 for a schedule inside the 3h lead time', async () => {
    const publishAt = futurePublishAt(1);
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await POST(
      jsonRequest({
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Porto walk',
        description: 'Walking the riverside.',
        publishing: {
          mode: 'scheduled',
          providers: ['youtube'],
          accounts: { youtube: ['UC1'] },
          schedule: { publishAt, timezone: 'UTC' },
        },
      }),
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBe('SCHEDULE_OUT_OF_RANGE');
    expect(client.__insertedSchedules).toHaveLength(0);
  });

  it('answers 401 without a session and 429 when rate limited', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 }) } as never);
    const unauth = await POST(jsonRequest({ media: { kind: 'upload', uploadId: UPLOAD_ID }, title: 'T', description: 'D', publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } }, tags: ['t'], privacyStatus: 'public' }));
    expect(unauth.status).toBe(401);

    authAs();
    vi.mocked(applyRateLimit).mockResolvedValue(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }),
    );
    const limited = await POST(jsonRequest({ media: { kind: 'upload', uploadId: UPLOAD_ID }, title: 'T', description: 'D', publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } }, tags: ['t'], privacyStatus: 'public' }));
    expect(limited.status).toBe(429);
  });

  it('answers 402 and neither claims nor schedules while the account has not joined the beta', async () => {
    const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    vi.mocked(assertAccessActive).mockResolvedValueOnce(
      NextResponse.json({ success: false, code: 'BETA_ACCESS_REQUIRED' }, { status: 402 }),
    );
    const response = await POST(jsonRequest({ media: { kind: 'upload', uploadId: UPLOAD_ID }, title: 'T', description: 'D', publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } }, tags: ['t'], privacyStatus: 'public' }));
    expect(response.status).toBe(402);
    expect(vi.mocked(assertAccessActive)).toHaveBeenCalledWith(USER_ID, { route: 'POST /api/media/publish-existing' });
    expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
    expect(client.__insertedSchedules).toHaveLength(0);
  });

  describe('publishAt', () => {
    function scheduledUploadBody(schedule: Record<string, unknown>): Record<string, unknown> {
      return {
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Porto walk',
        description: 'Walking the riverside.',
        publishing: { mode: 'scheduled', providers: ['youtube'], accounts: { youtube: ['UC1'] }, schedule },
      };
    }

    beforeEach(() => {
    });

    it('places the slot on publishAt\'s minute, wall-clock in the timezone', async () => {
      const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      const at = new Date(Date.now() + 48 * 60 * 60 * 1000);
      const local = new Date(at.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 16);
      const response = await POST(jsonRequest(scheduledUploadBody({ publishAt: `${local}:42`, timezone: 'America/Sao_Paulo' })));
      expect(response.status).toBe(200);
      const slot = client.__insertedSlots[0] as Record<string, unknown>;
      expect(slot.slot_at).toBe(new Date(`${local}:00-03:00`).toISOString());
      expect(client.__insertedSchedules[0]?.times).toEqual([local.slice(11, 16)]);
      expect(client.__insertedSchedules[0]?.timezone).toBe('America/Sao_Paulo');
    });

    it('answers 400 for an unknown timezone and for a publishAt that is not a datetime', async () => {
      const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      const badZone = await POST(jsonRequest(scheduledUploadBody({ publishAt: futurePublishAt(48), timezone: 'Mars/Olympus' })));
      expect(badZone.status).toBe(400);
      expect((await badZone.json()).field).toBe('publishing.schedule.timezone');
      const badAt = await POST(jsonRequest(scheduledUploadBody({ publishAt: 'next friday', timezone: 'UTC' })));
      expect(badAt.status).toBe(400);
      expect((await badAt.json()).field).toBe('publishing.schedule.publishAt');
      expect(client.__insertedSchedules).toHaveLength(0);
    });

    it('rejects the old start + times shape', async () => {
      const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      const response = await POST(
        jsonRequest(scheduledUploadBody({ startAt: futurePublishAt(48), times: ['09:00', '20:00'], timezone: 'UTC' })),
      );
      expect(response.status).toBe(400);
      expect(client.__insertedSchedules).toHaveLength(0);
    });
  });

  describe('one live slot per upload', () => {
    function uploadBody(mode: 'asap' | 'scheduled'): Record<string, unknown> {
      return {
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing:
          mode === 'asap'
            ? { mode, providers: ['youtube'], accounts: { youtube: ['UC1'] } }
            : { mode, providers: ['youtube'], accounts: { youtube: ['UC1'] }, schedule: { publishAt: futurePublishAt(48), timezone: 'UTC' } },
        tags: ['ready'],
        privacyStatus: 'public',
      };
    }

    it.each(['scheduled', 'asap'] as const)('answers 409 VIDEO_UPLOAD_SCHEDULED in %s mode when a live slot holds the upload', async (mode) => {
      const client = fakeSupabase({
        socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
        liveUploadSlots: [{ id: 'slot-held' }],
      });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      const { store } = mockUploadStore({ uploadRow: uploadRow() });

      const response = await POST(jsonRequest(uploadBody(mode)));
      expect(response.status).toBe(409);
      expect((await response.json()).code).toBe('VIDEO_UPLOAD_SCHEDULED');
      expect(store.updateUpload).not.toHaveBeenCalled();
      expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
      expect(client.__insertedSchedules).toHaveLength(0);
    });

    it('answers 409 and removes the schedule row when a concurrent call wins the slot index', async () => {
      const client = fakeSupabase({
        socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
        slotInsertError: {
          code: '23505',
          message: 'duplicate key value violates unique constraint "scheduled_posts_upload_media_ref_key"',
        },
      });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      mockUploadStore({ uploadRow: uploadRow() });
      const deletes: string[] = [];
      const from = client.from;
      client.from = vi.fn((table: string) => {
        const query = from(table);
        const del = query.delete.bind(query);
        query.delete = () => {
          deletes.push(table);
          return del();
        };
        return query;
      });

      const response = await POST(jsonRequest(uploadBody('scheduled')));
      expect(response.status).toBe(409);
      expect((await response.json()).code).toBe('VIDEO_UPLOAD_SCHEDULED');
      expect(deletes).toEqual(['schedules']);
    });

    it('answers 500 when the live-slot read fails, instead of scheduling blind', async () => {
      const client = fakeSupabase({
        socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
        liveUploadSlotsError: { message: 'connection reset' },
      });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      mockUploadStore({ uploadRow: uploadRow() });

      const response = await POST(jsonRequest(uploadBody('scheduled')));
      expect(response.status).toBe(500);
      expect(client.__insertedSchedules).toHaveLength(0);
    });
  });

  describe('ASAP idempotency (publish ledger)', () => {
    function asapUploadBody(): Record<string, unknown> {
      return {
        media: { kind: 'upload', uploadId: UPLOAD_ID },
        title: 'Ready video',
        description: 'Edited outside.',
        publishing: { mode: 'asap', providers: ['youtube', 'instagram'], accounts: { youtube: ['UC1'], instagram: ['ig-1'] } },
        tags: ['ready'],
        privacyStatus: 'public',
        idempotencyKey: 'asap-key-1',
      };
    }

    const recordedYoutube = { accountId: 'UC1', success: true, videoId: 'vid-1' };
    const recordedInstagram = { accountId: 'ig-1', success: true, mediaId: 'm-1' };

    function socialRows(): Record<string, unknown>[] {
      return [
        { provider: 'youtube', provider_account_id: 'UC1' },
        { provider: 'instagram', provider_account_id: 'ig-1' },
      ];
    }

    it('replays a retry whose accounts all published, without loading or claiming the upload', async () => {
      const client = fakeSupabase({
        socialRows: socialRows(),
        uploadRow: uploadRow({ status: 'consumed' }),
        ledgerClaims: {
          UC1: { outcome: 'published', result: recordedYoutube },
          'ig-1': { outcome: 'published', result: recordedInstagram },
        },
      });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      mockUploadStore({ uploadRow: uploadRow({ status: 'consumed' }) });

      const response = await POST(jsonRequest(asapUploadBody()));
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body).toMatchObject({ success: true, mode: 'asap', replayed: true });
      expect(body.publishes).toEqual([
        { provider: 'youtube', success: true, results: [recordedYoutube] },
        { provider: 'instagram', success: true, results: [recordedInstagram] },
      ]);
      expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
      expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
      const scopeId = deterministicUuid('publish-existing/v1', `${USER_ID}:asap-key-1`);
      expect(client.__rpcCalls[0]?.args.p_key).toBe(`publish:direct:existing:${scopeId}:youtube:UC1`);
    });

    it('publishes only the accounts with no recorded success and records their outcome', async () => {
      const client = fakeSupabase({
        socialRows: socialRows(),
        ledgerClaims: { UC1: { outcome: 'published', result: recordedYoutube } },
      });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      mockUploadStore({ uploadRow: uploadRow() });
      vi.mocked(dispatchPublish).mockResolvedValueOnce({
        success: true,
        provider: 'instagram',
        results: [recordedInstagram],
        logId: 'log-1',
      });

      const response = await POST(jsonRequest(asapUploadBody()));
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body).toMatchObject({ success: true, replayed: false });
      expect(vi.mocked(dispatchPublish)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(dispatchPublish).mock.calls[0]?.[0]).toBe('instagram');
      expect(body.publishes[0]).toEqual({ provider: 'youtube', success: true, results: [recordedYoutube] });
      const records = client.__rpcCalls.filter((call) => call.fn === 'record_publish_ledger');
      expect(records).toHaveLength(1);
      expect(records[0]?.args).toMatchObject({ p_status: 'published' });
    });

    it('answers 500 and publishes nothing when the ledger claim fails', async () => {
      const client = fakeSupabase({ socialRows: socialRows(), ledgerClaimError: { message: 'rpc down' } });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      mockUploadStore({ uploadRow: uploadRow() });

      const response = await POST(jsonRequest(asapUploadBody()));
      expect(response.status).toBe(500);
      expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
      expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
    });

    it('releases the claims as failed when the media cannot be verified', async () => {
      const client = fakeSupabase({ socialRows: socialRows() });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      mockUploadStore({ uploadRow: null });

      const response = await POST(jsonRequest(asapUploadBody()));
      expect(response.status).toBe(404);
      const records = client.__rpcCalls.filter((call) => call.fn === 'record_publish_ledger');
      expect(records).toHaveLength(2);
      expect(records.every((call) => call.args.p_status === 'failed')).toBe(true);
    });

    it('releases a provider\'s claims as failed when its handler throws', async () => {
      const client = fakeSupabase({ socialRows: socialRows() });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      mockUploadStore({ uploadRow: uploadRow() });
      vi.mocked(dispatchPublish)
        .mockResolvedValueOnce({ success: true, provider: 'youtube', results: [recordedYoutube], logId: 'log-1' })
        .mockRejectedValueOnce(new Error('instagram down'));

      const response = await POST(jsonRequest(asapUploadBody()));
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.success).toBe(false);
      expect(body.publishes[1]).toEqual({
        provider: 'instagram',
        success: false,
        results: [{ accountId: 'ig-1', success: false, error: 'instagram down', errorCode: 'transient' }],
      });
      const records = client.__rpcCalls.filter((call) => call.fn === 'record_publish_ledger');
      expect(records.map((call) => call.args.p_status)).toEqual(['published', 'failed']);
    });

    it('publishes without the ledger when the caller sends no key', async () => {
      const client = fakeSupabase({ socialRows: socialRows() });
      vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
      mockUploadStore({ uploadRow: uploadRow() });
      const { idempotencyKey: _omitted, ...body } = asapUploadBody();

      const response = await POST(jsonRequest(body));
      expect(response.status).toBe(200);
      expect(client.__rpcCalls).toHaveLength(0);
      expect(vi.mocked(dispatchPublish)).toHaveBeenCalledTimes(2);
    });
  });
});

describe('POST /api/media/publish-existing thumbnail', () => {
  const THUMBNAIL_ID = '44444444-4444-4444-8444-444444444444';
  const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

  function thumbnailRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return uploadRow({
      id: THUMBNAIL_ID,
      storage_path: `${USER_ID}/direct-uploads/${THUMBNAIL_ID}.jpg`,
      declared_content_type: 'image/jpeg',
      detected_content_type: 'image/jpeg',
      size_bytes: JPEG_BYTES.length,
      ...overrides,
    });
  }

  function mockUploads(thumbnail: Record<string, unknown> | null, thumbnailBytes: Uint8Array = JPEG_BYTES) {
    const { store, storage } = mockUploadStore({ uploadRow: uploadRow() });
    store.getUpload.mockImplementation(async (id: string) => {
      if (id === UPLOAD_ID) return uploadRow();
      if (id === THUMBNAIL_ID) return thumbnail;
      return null;
    });
    storage.open.mockImplementation(async (path: string) => ({
      blob: new Blob([path.endsWith('.jpg') ? new Uint8Array(thumbnailBytes) : new Uint8Array([1, 2, 3])]),
      release: vi.fn(async () => undefined),
    }));
    return { store, storage };
  }

  function asapBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      media: { kind: 'upload', uploadId: UPLOAD_ID },
      title: 'Ready video',
      description: 'Edited outside.',
      publishing: { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } },
      tags: ['ready'],
      privacyStatus: 'public',
      thumbnailUploadId: THUMBNAIL_ID,
      firstComment: DEFAULT_FIRST_COMMENT,
      ...overrides,
    };
  }

  function youtubeClient() {
    const client = fakeSupabase({ socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    return client;
  }

  it('publishes the thumbnail with the video to YouTube and claims only the video upload', async () => {
    youtubeClient();
    mockUploads(thumbnailRow());

    const response = await POST(jsonRequest(asapBody()));

    expect(response.status).toBe(200);
    expect(vi.mocked(claimUploadForPublish)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(claimUploadForPublish).mock.calls[0]?.[3]).toBe(UPLOAD_ID);
    const form = vi.mocked(dispatchPublish).mock.calls[0]?.[1] as FormData;
    const thumbnail = form.get('thumbnail');
    expect(thumbnail).toBeInstanceOf(File);
    expect((thumbnail as File).type).toBe('image/jpeg');
    expect(Buffer.from(await (thumbnail as File).arrayBuffer()).equals(Buffer.from(JPEG_BYTES))).toBe(true);
  });

  it('publishes without a thumbnail field when none is sent', async () => {
    youtubeClient();
    mockUploads(null);

    const response = await POST(jsonRequest(asapBody({ thumbnailUploadId: undefined })));

    expect(response.status).toBe(200);
    const form = vi.mocked(dispatchPublish).mock.calls[0]?.[1] as FormData;
    expect(form.has('thumbnail')).toBe(false);
  });

  it('removes the thumbnail with the video and marks its upload consumed after the publish', async () => {
    youtubeClient();
    const { store, storage } = mockUploads(thumbnailRow());

    const response = await POST(jsonRequest(asapBody()));

    expect(response.status).toBe(200);
    expect(storage.remove).toHaveBeenCalledWith([`${USER_ID}/direct-uploads/${THUMBNAIL_ID}.jpg`]);
    expect(store.updateUpload).toHaveBeenCalledWith(THUMBNAIL_ID, 'ready', expect.objectContaining({ status: 'consumed' }));
  });

  it('answers 409 and publishes nothing when a live slot already holds the thumbnail upload', async () => {
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
      thumbnailSlots: [{ id: 'slot-9' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploads(thumbnailRow());

    const response = await POST(jsonRequest(asapBody()));

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe('VIDEO_UPLOAD_SCHEDULED');
    expect(body.error).toContain('thumbnailUploadId');
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it('answers 404 and publishes nothing when the thumbnail upload is not found', async () => {
    youtubeClient();
    mockUploads(null);

    const response = await POST(jsonRequest(asapBody()));

    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe('thumbnailUploadId: Video upload not found.');
    expect(vi.mocked(claimUploadForPublish)).not.toHaveBeenCalled();
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it("answers 404 for another user's thumbnail upload", async () => {
    youtubeClient();
    mockUploads(thumbnailRow({ user_id: 'someone-else' }));

    const response = await POST(jsonRequest(asapBody()));

    expect(response.status).toBe(404);
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it('answers 400 THUMBNAIL_INVALID when the thumbnail upload is a video, publishing nothing', async () => {
    youtubeClient();
    mockUploads(thumbnailRow({ declared_content_type: 'video/mp4', detected_content_type: 'video/mp4' }));

    const response = await POST(jsonRequest(asapBody()));

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBe('THUMBNAIL_INVALID');
    expect(body.error).toContain('JPEG or PNG image of at most 2 MB');
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it('answers 400 THUMBNAIL_INVALID when the thumbnail upload is over 2 MB', async () => {
    youtubeClient();
    mockUploads(thumbnailRow({ size_bytes: 2 * 1024 * 1024 + 1 }));

    const response = await POST(jsonRequest(asapBody()));

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('THUMBNAIL_INVALID');
  });

  it('answers 400 THUMBNAIL_INVALID when the stored bytes are not the declared image', async () => {
    youtubeClient();
    mockUploads(thumbnailRow(), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));

    const response = await POST(jsonRequest(asapBody()));

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('THUMBNAIL_INVALID');
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it('answers 400 naming the field when no YouTube account is targeted', async () => {
    const client = fakeSupabase({ socialRows: [{ provider: 'instagram', provider_account_id: 'ig-1' }] });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUploads(thumbnailRow());

    const response = await POST(
      jsonRequest(asapBody({ publishing: { mode: 'asap', providers: ['instagram'], accounts: { instagram: ['ig-1'] } } })),
    );

    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('thumbnailUploadId');
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });

  it('stores the thumbnail upload id on the scheduled slot and keeps the thumbnail until the slot time', async () => {
    const client = youtubeClient();
    const { store, storage } = mockUploads(thumbnailRow());

    const response = await POST(
      jsonRequest(
        asapBody({
          publishing: {
            mode: 'scheduled',
            providers: ['youtube'],
            accounts: { youtube: ['UC1'] },
            schedule: { publishAt: futurePublishAt(48), timezone: 'UTC' },
          },
          idempotencyKey: 'key-thumbnail',
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(client.__insertedSlots[0]).toMatchObject({ media_ref: UPLOAD_ID, thumbnail_upload_id: THUMBNAIL_ID });
    expect(store.updateUpload).toHaveBeenCalledWith(THUMBNAIL_ID, 'ready', expect.objectContaining({ expires_at: expect.any(String) }));
    expect(storage.open).not.toHaveBeenCalled();
  });

  it('answers 409 and stores no slot when the thumbnail upload was consumed before the slot was staged', async () => {
    const client = youtubeClient();
    const { store } = mockUploads(thumbnailRow());
    store.updateUpload.mockImplementation(async (id: string) => id !== THUMBNAIL_ID);

    const response = await POST(
      jsonRequest(
        asapBody({
          publishing: {
            mode: 'scheduled',
            providers: ['youtube'],
            accounts: { youtube: ['UC1'] },
            schedule: { publishAt: futurePublishAt(48), timezone: 'UTC' },
          },
          idempotencyKey: 'key-thumbnail-consumed',
        }),
      ),
    );

    expect(response.status).toBe(409);
    expect((await response.json()).field).toBe('thumbnailUploadId');
    expect(client.__insertedSlots).toHaveLength(0);
  });

  it('holds the thumbnail upload id on the awaiting-approval slot without reading its bytes', async () => {
    const client = fakeSupabase({
      socialRows: [{ provider: 'youtube', provider_account_id: 'UC1' }],
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const { storage } = mockUploads(thumbnailRow());
    authAs(null, true, true);

    const response = await POST(jsonRequest(asapBody({ idempotencyKey: 'hold-thumbnail' })));

    expect(response.status).toBe(200);
    expect((await response.json()).approvalRequired).toBe(true);
    expect(client.__insertedSlots[0]).toMatchObject({ status: 'awaiting_approval', thumbnail_upload_id: THUMBNAIL_ID });
    expect(storage.open).not.toHaveBeenCalled();
    expect(vi.mocked(dispatchPublish)).not.toHaveBeenCalled();
  });
});
