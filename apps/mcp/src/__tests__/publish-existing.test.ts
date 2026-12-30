import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import type { PostEngineerClient } from '../client.js';
import type { PublishExistingInput } from '../client-types.js';
import { publishExisting } from '../client-publish-existing.js';
import { ApiError } from '../errors.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PublishExistingSchema, type PublishExistingArgs } from '../publish-existing-shape.js';
import { handlePublishExisting } from '../tools-publish-existing.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) =>
    handler(args),
}));

const ACCOUNTS_LISTING = {
  authenticated: true,
  refreshPending: false,
  accounts: [
    { provider: 'youtube', recordId: 'rec-1', channelId: 'UC1', channelName: 'Maria Cooks' },
    { provider: 'instagram', recordId: 'rec-2', igUserId: 'ig-1', username: 'maria.cooks' },
    { provider: 'instagram', recordId: 'rec-3', igUserId: 'ig-2', username: 'maria.travels' },
    { provider: 'blogger', recordId: 'rec-4', providerAccountId: 'blog-1', name: 'Porto Notes' },
    { provider: 'telegram', recordId: 'rec-5', providerAccountId: 'tg-1', name: 'Canal' },
  ],
};

const PERSONA_ID = '33333333-3333-4333-8333-333333333333';

const SCHEDULED_REPLY = {
  success: true,
  mode: 'scheduled',
  replayed: false,
  schedule: { id: 'sched-1' },
  slots: [{ id: 'slot-1', slot_at: '2026-12-01T20:00:00.000Z', title: 'T', status: 'ready' }],
};

const ASAP_REPLY = {
  success: true,
  mode: 'asap',
  replayed: false,
  mediaKind: 'upload',
  publishes: [
    { provider: 'youtube', success: true, results: [{ accountId: 'UC1', success: true, videoUrl: 'https://youtu.be/v1' }] },
    { provider: 'instagram', success: true, results: [{ accountId: 'ig-1', success: true, permalink: 'https://instagram.com/p/1' }] },
  ],
  logId: 'log-1',
};

function fakeClient(publishReply: () => Promise<unknown>, bound: Record<string, string[]> = {}) {
  const request = vi.fn(async (path: string, _init?: unknown): Promise<unknown> => {
    if (path.startsWith('/api/persona/publishing-accounts')) {
      const defaults = { youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [], pinterest: [], '3speak': [], fanvue: [], telegram: [], tumblr: [], ghost: [], wordpress: [], blogger: [], mastodon: [], devto: [], hashnode: [], ...bound };
      return { success: true, defaults };
    }
    if (path === '/api/media/publish-existing') return publishReply();
    throw new Error(`unexpected request ${path}`);
  });
  const client = {
    request,
    getHeaders: (includeContentType = true) => (includeContentType ? { 'Content-Type': 'application/json' } : {}),
    listSocialAccounts: vi.fn(async () => ACCOUNTS_LISTING),
    listPersonas: vi.fn(async () => ({ personas: [] })),
  } as unknown as PostEngineerClient;
  return { client, request };
}

function publishBody(request: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const call = request.mock.calls.find(([path]) => path === '/api/media/publish-existing') as [string, { body: string }] | undefined;
  if (call === undefined) throw new Error('publish-existing was never called');
  return JSON.parse(call[1].body) as Record<string, unknown>;
}

function textOf(response: { content: Array<{ type: string; text?: string }> }): string {
  const block = response.content[0];
  return block?.type === 'text' && typeof block.text === 'string' ? block.text : '';
}

function args(overrides: Partial<PublishExistingArgs> = {}): PublishExistingArgs {
  return {
    mediaKind: 'upload',
    uploadId: '33333333-3333-4333-8333-333333333333',
    accounts: ['UC1'],
    personaId: PERSONA_ID,
    title: 'T',
    firstComment: 'First!',
    description: 'D',
    mode: 'scheduled',
    publishAt: '2026-12-01T20:00:00',
    timezone: 'UTC',
    noPrompt: true,
    ...overrides,
  };
}

describe('publish_existing schema', () => {
  it('takes an image only from imagePath: base64 bytes are never a tool argument', () => {
    const image = { mediaKind: 'image' as const };
    const missing = PublishExistingSchema.safeParse(args(image));
    expect(missing.success).toBe(false);
    expect(JSON.stringify(missing.error?.issues)).toContain('create_upload');
    expect(PublishExistingSchema.safeParse(args({ ...image, imagePath: '/tmp/a.png' })).success).toBe(true);
    expect(PublishExistingSchema.safeParse({ ...args({ ...image, imagePath: '/tmp/a.png' }), imageData: 'iVBORw0KGgo=' }).success).toBe(false);
  });

  it('requires mode, and publishAt exactly when scheduled', () => {
    const { mode: _mode, ...noMode } = args();
    expect(PublishExistingSchema.safeParse(noMode).success).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ publishAt: undefined })).success).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ mode: 'asap' })).success).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ mode: 'asap', publishAt: undefined })).success).toBe(true);
    expect(PublishExistingSchema.safeParse(args({ publishAt: 'next friday' })).success).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ firstComment: undefined })).success).toBe(true);
    expect(PublishExistingSchema.safeParse(args({ firstComment: '   ' })).success).toBe(false);
  });

  it('rejects skillPath in mode asap and noPrompt combined with a prompt reference', () => {
    expect(PublishExistingSchema.safeParse(args({ mode: 'asap', publishAt: undefined, skillPath: '/tmp/skill/SKILL.md' })).success).toBe(false);
    const named = args({ promptRef: `local:my-skill@sha256:${'a'.repeat(64)}`, noPrompt: true });
    const parsed = PublishExistingSchema.safeParse(named);
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain('Pass noPrompt or a prompt reference, not both.');
  });

  it('requires a personaId uuid', () => {
    const { personaId: _personaId, ...noPersona } = args();
    const missing = PublishExistingSchema.safeParse(noPersona);
    expect(missing.success).toBe(false);
    expect(JSON.stringify(missing.error?.issues)).toContain('personaId');
    expect(PublishExistingSchema.safeParse(args({ personaId: '  ' })).success).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ personaId: 'Maria' })).success).toBe(false);
  });

  it('rejects the old single-provider and start + times fields', () => {
    expect(PublishExistingSchema.safeParse({ ...args(), provider: 'youtube' }).success).toBe(false);
    expect(PublishExistingSchema.safeParse({ ...args(), accountIds: ['UC1'] }).success).toBe(false);
    expect(PublishExistingSchema.safeParse({ ...args(), startAt: '2026-12-01T20:00:00', times: ['20:00'] }).success).toBe(false);
  });
});

describe('publish_existing text media schema', () => {
  it('accepts mediaKind text without uploadId or imagePath', () => {
    expect(
      PublishExistingSchema.safeParse(args({ mediaKind: 'text', uploadId: undefined, accounts: ['blog-1'], firstComment: undefined })),
    ).toMatchObject({ success: true });
    expect(PublishExistingSchema.safeParse(args({ mediaKind: 'text', uploadId: undefined })).success).toBe(true);
    expect(PublishExistingSchema.safeParse({ ...args({ mediaKind: 'text', uploadId: undefined }), media: { kind: 'text' } }).success).toBe(false);
  });
});

describe('publish_existing carousel', () => {
  const FIRST = '22222222-2222-4222-8222-222222222222';
  const SECOND = '55555555-5555-4555-8555-555555555555';

  it('accepts uploadIds starting with uploadId for mediaKind upload', () => {
    expect(PublishExistingSchema.safeParse(args({ uploadId: FIRST, uploadIds: [FIRST, SECOND] })).success).toBe(true);
  });

  it('rejects uploadIds that do not start with uploadId or repeat an id', () => {
    expect(PublishExistingSchema.safeParse(args({ uploadId: FIRST, uploadIds: [SECOND, FIRST] })).success).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ uploadId: FIRST, uploadIds: [FIRST, FIRST] })).success).toBe(false);
  });

  it('rejects uploadIds with mediaKind image and imagePaths with mediaKind upload', () => {
    expect(
      PublishExistingSchema.safeParse(args({ mediaKind: 'image', uploadId: undefined, imagePath: '/tmp/a.png', uploadIds: [FIRST, SECOND] })).success,
    ).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ uploadIds: undefined, imagePaths: ['/tmp/a.png', '/tmp/b.png'] })).success).toBe(false);
  });

  it('accepts imagePaths for mediaKind image and rejects imagePath plus imagePaths', () => {
    expect(
      PublishExistingSchema.safeParse(args({ mediaKind: 'image', uploadId: undefined, imagePaths: ['/tmp/a.png', '/tmp/b.png'] })).success,
    ).toBe(true);
    expect(
      PublishExistingSchema.safeParse(
        args({ mediaKind: 'image', uploadId: undefined, imagePath: '/tmp/a.png', imagePaths: ['/tmp/a.png', '/tmp/b.png'] }),
      ).success,
    ).toBe(false);
  });

  it('rejects a thumbnail that is the video upload itself', () => {
    const parsed = PublishExistingSchema.safeParse(args({ uploadId: FIRST, thumbnailUploadId: FIRST }));
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(JSON.stringify(parsed.error.issues)).toContain('thumbnailUploadId must be a different upload than the video.');
    }
  });

  it('rejects repeated uploadIds even when uploadId is omitted', () => {
    const parsed = PublishExistingSchema.safeParse(args({ uploadId: undefined, uploadIds: [FIRST, FIRST] }));
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(JSON.stringify(parsed.error.issues)).toContain('uploadIds must not repeat an upload');
    }
  });

  it('rejects imagePaths that repeat an image', () => {
    const parsed = PublishExistingSchema.safeParse(
      args({ mediaKind: 'image', uploadId: undefined, imagePaths: ['/tmp/a.png', '/tmp/a.png'] }),
    );
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(JSON.stringify(parsed.error.issues)).toContain('imagePaths must not repeat an image');
    }
  });

  it('rejects a carousel with a thumbnail or a script', () => {
    expect(PublishExistingSchema.safeParse(args({ uploadId: FIRST, uploadIds: [FIRST, SECOND], thumbnailUploadId: SECOND })).success).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ uploadId: FIRST, uploadIds: [FIRST, SECOND], scriptId: SECOND })).success).toBe(false);
    expect(
      PublishExistingSchema.safeParse(
        args({ mediaKind: 'image', uploadId: undefined, imagePaths: ['/tmp/a.png', '/tmp/b.png'], thumbnailUploadId: SECOND }),
      ).success,
    ).toBe(false);
    expect(
      PublishExistingSchema.safeParse(
        args({ mediaKind: 'image', uploadId: undefined, imagePaths: ['/tmp/a.png', '/tmp/b.png'], scriptId: SECOND }),
      ).success,
    ).toBe(false);
  });

  it('sends uploadIds in the media block of the publish-existing body', async () => {
    const { client, request } = fakeClient(async () => SCHEDULED_REPLY);
    await publishExisting(client, {
      media: { kind: 'upload', uploadId: FIRST, uploadIds: [FIRST, SECOND] },
      accounts: { instagram: ['ig-1'] },
      personaId: PERSONA_ID,
      title: 'T',
      description: 'D',
      mode: 'scheduled',
      publishAt: '2026-12-01T20:00:00',
      timezone: 'UTC',
      idempotencyKey: 'key-carousel',
    });
    expect(publishBody(request).media).toEqual({ kind: 'upload', uploadId: FIRST, uploadIds: [FIRST, SECOND] });
  });
});

describe('publish_existing client call', () => {
  const BASE: PublishExistingInput = {
    media: { kind: 'upload', uploadId: '33333333-3333-4333-8333-333333333333' },
    accounts: { youtube: ['UC1'], instagram: ['ig-1'] },
    personaId: PERSONA_ID,
    title: 'T',
    firstComment: 'First!',
    description: 'D',
    mode: 'scheduled',
    publishAt: '2026-12-01T20:00:00',
    timezone: 'UTC',
    idempotencyKey: 'key-1',
  };

  it('sends every network of the accounts in one publishing block', async () => {
    const { client, request } = fakeClient(async () => SCHEDULED_REPLY);
    await publishExisting(client, { ...BASE, boardId: 'board-1', personaId: PERSONA_ID, tags: ['t'], privacyStatus: 'public', caption: 'C' });
    expect(publishBody(request)).toEqual({
      media: { kind: 'upload', uploadId: '33333333-3333-4333-8333-333333333333' },
      title: 'T',
      firstComment: 'First!',
      description: 'D',
      idempotencyKey: 'key-1',
      personaId: PERSONA_ID,
      tags: ['t'],
      privacyStatus: 'public',
      caption: 'C',
      publishing: {
        mode: 'scheduled',
        providers: ['youtube', 'instagram'],
        accounts: { youtube: ['UC1'], instagram: ['ig-1'] },
        schedule: { publishAt: '2026-12-01T20:00:00', timezone: 'UTC' },
        pinterestBoardId: 'board-1',
      },
    });
  });

  it('sends scheduleMode site inside the schedule block', async () => {
    const { client, request } = fakeClient(async () => SCHEDULED_REPLY);
    await publishExisting(client, { ...BASE, scheduleMode: 'site' });
    expect((publishBody(request).publishing as { schedule: unknown }).schedule).toEqual({
      publishAt: '2026-12-01T20:00:00',
      timezone: 'UTC',
      scheduleMode: 'site',
    });
  });

  it('rejects scheduleMode with asap, native and unknown values', () => {
    expect(PublishExistingSchema.safeParse(args({ mode: 'asap', publishAt: undefined, scheduleMode: 'site' })).success).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ scheduleMode: 'native' as never })).success).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ scheduleMode: 'later' as never })).success).toBe(false);
    expect(PublishExistingSchema.safeParse(args({ scheduleMode: 'site' })).success).toBe(true);
    expect(PublishExistingSchema.safeParse(args({})).success).toBe(true);
  });

  it('sends media kind text with no uploadId for Blogger', async () => {
    const { client, request } = fakeClient(async () => ({
      success: true,
      mode: 'asap',
      replayed: false,
      mediaKind: 'text',
      publishes: [
        {
          provider: 'blogger',
          success: true,
          results: [
            {
              accountId: 'blog-1',
              success: true,
              postId: 'post-42',
              permalink: 'https://porto.blogspot.com/2026/12/porto-notes.html',
              videoUrl: 'https://porto.blogspot.com/2026/12/porto-notes.html',
            },
          ],
        },
      ],
      logId: 'log-1',
    }));
    const result = await publishExisting(client, {
      ...BASE,
      media: { kind: 'text' },
      accounts: { blogger: ['blog-1'] },
      firstComment: undefined,
      mode: 'asap',
      publishAt: undefined,
    });
    expect(publishBody(request)).toMatchObject({
      media: { kind: 'text' },
      title: 'T',
      description: 'D',
      publishing: { mode: 'asap', providers: ['blogger'], accounts: { blogger: ['blog-1'] } },
    });
    expect(publishBody(request).media).toEqual({ kind: 'text' });
    expect(publishBody(request)).not.toHaveProperty('firstComment');
    expect(result).toMatchObject({ mode: 'asap', mediaKind: 'text', success: true });
  });

  it('sends no schedule for asap and omits unset optional fields', async () => {
    const { client, request } = fakeClient(async () => ASAP_REPLY);
    await publishExisting(client, { ...BASE, mode: 'asap', publishAt: undefined });
    const body = publishBody(request);
    expect(body.publishing).not.toHaveProperty('schedule');
    expect(body.publishing).not.toHaveProperty('pinterestBoardId');
    for (const field of ['tags', 'privacyStatus', 'caption']) expect(body).not.toHaveProperty(field);
  });

  it('keeps a dead-account warning and drops a malformed one', async () => {
    const warning = { code: 'account_needs_reconnect', accounts: [{ provider: 'youtube', accountId: 'UC1' }] };
    const { client } = fakeClient(async () => ({
      ...SCHEDULED_REPLY,
      warnings: [warning, { code: 'account_needs_reconnect', accounts: [{ provider: 'not-a-provider', accountId: 'x' }] }, 'invalid_credentials'],
    }));
    const result = await publishExisting(client, BASE);
    expect(result.mode).toBe('scheduled');
    if (result.mode !== 'scheduled') return;
    expect(result.warnings).toEqual([warning]);
    expect(JSON.stringify(result)).not.toContain('invalid_credentials');
  });

  it('schedules when the warning list is malformed', async () => {
    const { client } = fakeClient(async () => ({ ...SCHEDULED_REPLY, warnings: 'invalid_credentials' }));
    const result = await publishExisting(client, BASE);
    expect(result.mode).toBe('scheduled');
    if (result.mode !== 'scheduled') return;
    expect(result.warnings).toBeUndefined();
  });

  it('drops a reconnect warning with no accounts, an empty account id, or a non-list accounts field', async () => {
    const { client } = fakeClient(async () => ({
      ...SCHEDULED_REPLY,
      warnings: [
        { code: 'account_needs_reconnect', accounts: [] },
        { code: 'account_needs_reconnect', accounts: [{ provider: 'youtube', accountId: '' }] },
        { code: 'account_needs_reconnect', accounts: 'youtube' },
      ],
    }));
    const result = await publishExisting(client, BASE);
    expect(result.mode).toBe('scheduled');
    if (result.mode !== 'scheduled') return;
    expect(result.warnings).toBeUndefined();
  });

  it('narrows an asap reply, replayed flag included', async () => {
    const { client } = fakeClient(async () => ({ ...ASAP_REPLY, replayed: true }));
    const result = await publishExisting(client, { ...BASE, mode: 'asap', publishAt: undefined });
    expect(result).toMatchObject({ mode: 'asap', success: true, replayed: true, mediaKind: 'upload', logId: 'log-1' });
  });

  it('defaults a slot status to ready', async () => {
    const { client } = fakeClient(async () => ({ ...SCHEDULED_REPLY, slots: [{ id: 'slot-1', slot_at: '2026-12-01T20:00:00.000Z', title: 'T' }] }));
    const result = await publishExisting(client, BASE);
    expect(result.mode === 'scheduled' && result.slots[0]?.status).toBe('ready');
  });

  it.each([
    ['no mode', { success: true }],
    ['a slot without its fields', { ...SCHEDULED_REPLY, slots: [{ id: 'slot-1' }] }],
    ['a slot that is not an object', { ...SCHEDULED_REPLY, slots: ['slot-1'] }],
    ['an unknown media kind', { ...ASAP_REPLY, mediaKind: 'video' }],
    ['a publish without results', { ...ASAP_REPLY, publishes: [{ provider: 'instagram' }] }],
  ])('rejects a malformed body (%s) instead of reporting success', async (_label, reply) => {
    const { client } = fakeClient(async () => reply);
    await expect(publishExisting(client, BASE)).rejects.toThrow(/Malformed publish-existing/);
  });
});

describe('publish_existing tool handler', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'publish-existing-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('names account_needs_reconnect in the tool text without a provider error', async () => {
    const { client } = fakeClient(async () => ({
      ...SCHEDULED_REPLY,
      warnings: [{ code: 'account_needs_reconnect', accounts: [{ provider: 'youtube', accountId: 'UC1' }] }],
    }));
    const response = await handlePublishExisting(client, args());
    const text = textOf(response);
    expect(text).toContain('Warning account_needs_reconnect: reconnect youtube UC1');
    expect(text).toContain('"code":"account_needs_reconnect"');
    expect(text).not.toMatch(/invalid_credentials|OAuthException|Unauthorized/);
  });

  it('fails fast without a first comment when a target network posts one', async () => {
    const { client, request } = fakeClient(async () => ASAP_REPLY);
    const response = await handlePublishExisting(client, args({ firstComment: undefined }));
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('firstComment is required');
    expect(request.mock.calls.some(([path]) => path === '/api/media/publish-existing')).toBe(false);
  });

  it('requires a first comment for a Telegram target too', async () => {
    const { client, request } = fakeClient(async () => ASAP_REPLY);
    const response = await handlePublishExisting(client, args({ accounts: ['tg-1'], firstComment: undefined }));
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('firstComment is required for telegram:');
    expect(request.mock.calls.some(([path]) => path === '/api/media/publish-existing')).toBe(false);
  });

  it("surfaces a malformed publishing-accounts response instead of reporting no bound accounts", async () => {
    const request = vi.fn(async (path: string) => {
      if (path.startsWith('/api/persona/publishing-accounts')) return { success: true, defaults: { youtube: ['UC1'] } };
      throw new Error(`unexpected request ${path}`);
    });
    const client = {
      request,
      getHeaders: () => ({ 'Content-Type': 'application/json' }),
      listSocialAccounts: vi.fn(async () => ACCOUNTS_LISTING),
      listPersonas: vi.fn(async () => ({ personas: [] })),
    } as unknown as PostEngineerClient;
    const response = await handlePublishExisting(client, args({ accounts: undefined, personaId: PERSONA_ID }));
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain("could not read the persona's publishing accounts: Malformed response from GET /api/persona/publishing-accounts");
    expect(textOf(response)).not.toContain('no account bound to it');
  });

  it('stops before publishing when an account reference matches nothing', async () => {
    const { client, request } = fakeClient(async () => ASAP_REPLY);
    const response = await handlePublishExisting(client, args({ accounts: ['nobody'] }));
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('No account matches "nobody"');
    expect(request).not.toHaveBeenCalled();
  });

  it("publishes to the persona's bound accounts when no accounts are given", async () => {
    const { client, request } = fakeClient(async () => SCHEDULED_REPLY, { youtube: ['UC1'], instagram: ['ig-2'] });
    const response = await handlePublishExisting(client, args({ accounts: undefined, personaId: PERSONA_ID }));
    expect(response.isError).toBeUndefined();
    const body = publishBody(request);
    expect(body).toMatchObject({ personaId: PERSONA_ID, publishing: { providers: ['youtube', 'instagram'], accounts: { youtube: ['UC1'], instagram: ['ig-2'] } } });
    expect(textOf(response)).toContain("Resolved: the persona's bound accounts: youtube (UC1); instagram (ig-2).");
  });

  it('asks where to publish when the persona has no bound accounts and none are given', async () => {
    const none = fakeClient(async () => SCHEDULED_REPLY);
    const unbound = await handlePublishExisting(none.client, args({ accounts: undefined, personaId: PERSONA_ID }));
    expect(textOf(unbound)).toContain('the persona has no account bound to it');
    expect(none.request.mock.calls.some(([path]) => path === '/api/media/publish-existing')).toBe(false);
  });

  it('passes the caller key through, and generates one per call when omitted', async () => {
    const { client, request } = fakeClient(async () => SCHEDULED_REPLY);
    await handlePublishExisting(client, args({ idempotencyKey: 'my-key' }));
    expect(publishBody(request).idempotencyKey).toBe('my-key');
    request.mockClear();
    await handlePublishExisting(client, args());
    expect(publishBody(request).idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('summarizes a schedule, and notes a replay', async () => {
    const { client } = fakeClient(async () => SCHEDULED_REPLY);
    const text = textOf(await handlePublishExisting(client, args()));
    expect(text).toContain('Scheduled existing upload.\nSchedule sched-1.\n- postId slot-1 at 2026-12-01T20:00:00.000Z (ready)');
    expect(text).toContain('"scheduleId":"sched-1"');
    const replay = fakeClient(async () => ({ ...SCHEDULED_REPLY, replayed: true }));
    expect(textOf(await handlePublishExisting(replay.client, args()))).toContain('(replayed: the same request was already scheduled)');
  });

  it('summarizes an asap replay and mixed per-account outcomes', async () => {
    const replay = fakeClient(async () => ({ ...ASAP_REPLY, replayed: true }));
    const replayed = textOf(await handlePublishExisting(replay.client, args({ mode: 'asap', publishAt: undefined })));
    expect(replayed).toContain('(replayed from the first call: nothing was posted again)');
    const mixed = fakeClient(async () => ({
      ...ASAP_REPLY,
      success: false,
      publishes: [
        {
          provider: 'instagram',
          success: false,
          results: [
            { accountId: 'ig-1', success: true },
            { accountId: 'ig-2', success: false, error: 'revoked token' },
            { accountId: 'ig-3', success: false },
          ],
        },
      ],
    }));
    const text = textOf(await handlePublishExisting(mixed.client, args({ mode: 'asap', publishAt: undefined })));
    expect(text).toContain('(some networks failed)');
    expect(text).toContain('instagram: FAILED\n- ig-1: published\n- ig-2: FAILED — revoked token\n- ig-3: FAILED — unknown error');
  });

  it('publishes Blogger with mediaKind text and no first comment or upload', async () => {
    const { client, request } = fakeClient(async () => ({
      success: true,
      mode: 'asap',
      replayed: false,
      mediaKind: 'text',
      publishes: [
        {
          provider: 'blogger',
          success: true,
          results: [
            {
              accountId: 'blog-1',
              success: true,
              postId: 'post-42',
              permalink: 'https://porto.blogspot.com/2026/12/porto-notes.html',
              videoUrl: 'https://porto.blogspot.com/2026/12/porto-notes.html',
            },
          ],
        },
      ],
      logId: 'log-1',
    }));
    const response = await handlePublishExisting(
      client,
      args({ mediaKind: 'text', uploadId: undefined, accounts: ['blog-1'], firstComment: undefined, mode: 'asap', publishAt: undefined }),
    );
    expect(response.isError).toBeUndefined();
    const body = publishBody(request);
    expect(body.media).toEqual({ kind: 'text' });
    expect(body.publishing).toMatchObject({ providers: ['blogger'], accounts: { blogger: ['blog-1'] } });
    expect(body).not.toHaveProperty('firstComment');
    const text = textOf(response);
    expect(text).toContain('Published existing text (all networks succeeded).');
    expect(text).toContain('blogger: published');
    expect(text).toContain('https://porto.blogspot.com/2026/12/porto-notes.html');
    expect(text).toContain('"mediaKind":"text"');
  });

  it('rejects Blogger with upload or image media and names mediaKind text', async () => {
    const upload = fakeClient(async () => ASAP_REPLY);
    const uploadResponse = await handlePublishExisting(
      upload.client,
      args({ mediaKind: 'upload', accounts: ['blog-1'], firstComment: undefined, mode: 'asap', publishAt: undefined }),
    );
    expect(uploadResponse.isError).toBe(true);
    expect(textOf(uploadResponse)).toContain('blogger publish text only: use mediaKind text (no uploadId or imagePath).');
    expect(upload.request).not.toHaveBeenCalled();

    const image = fakeClient(async () => ASAP_REPLY);
    const imageResponse = await handlePublishExisting(
      image.client,
      args({ mediaKind: 'image', uploadId: undefined, imagePath: '/tmp/not-read.png', accounts: ['blog-1'], firstComment: undefined, mode: 'asap', publishAt: undefined }),
    );
    expect(imageResponse.isError).toBe(true);
    expect(textOf(imageResponse)).toContain('blogger publish text only: use mediaKind text (no uploadId or imagePath).');
    expect(image.request).not.toHaveBeenCalled();
  });

  it('names only the comment networks when firstComment is missing in a mixed call', async () => {
    const { client, request } = fakeClient(async () => ASAP_REPLY);
    const response = await handlePublishExisting(
      client,
      args({ mediaKind: 'upload', accounts: ['blog-1', 'ig-1'], firstComment: undefined, mode: 'asap', publishAt: undefined }),
    );
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('firstComment is required for instagram:');
    expect(textOf(response)).not.toContain('firstComment is required for blogger');
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects a blank title or description for a text-only post', async () => {
    for (const overrides of [{ title: '   ' }, { description: '   ' }]) {
      const { client, request } = fakeClient(async () => ASAP_REPLY);
      const response = await handlePublishExisting(
        client,
        args({
          mediaKind: 'text',
          uploadId: undefined,
          accounts: ['blog-1'],
          firstComment: undefined,
          mode: 'asap',
          publishAt: undefined,
          ...overrides,
        }),
      );
      expect(response.isError).toBe(true);
      expect(textOf(response)).toContain(
        'blogger publish text only: title and description are the post and must not be blank.',
      );
      expect(request).not.toHaveBeenCalled();
    }
  });

  it('rejects text media on YouTube and mixing Blogger with YouTube', async () => {
    const youtube = fakeClient(async () => ASAP_REPLY);
    const youtubeResponse = await handlePublishExisting(
      youtube.client,
      args({ mediaKind: 'text', uploadId: undefined, accounts: ['UC1'], mode: 'asap', publishAt: undefined }),
    );
    expect(youtubeResponse.isError).toBe(true);
    expect(textOf(youtubeResponse)).toContain('mediaKind text goes to blogger only; drop the youtube account(s).');
    expect(youtube.request).not.toHaveBeenCalled();

    const mixedMedia = fakeClient(async () => ASAP_REPLY);
    const mixedMediaResponse = await handlePublishExisting(
      mixedMedia.client,
      args({ mediaKind: 'upload', accounts: ['blog-1', 'UC1'], mode: 'asap', publishAt: undefined }),
    );
    expect(mixedMediaResponse.isError).toBe(true);
    expect(textOf(mixedMediaResponse)).toContain(
      'cannot mix text-only providers (blogger) with media providers in one call.',
    );
    expect(mixedMedia.request).not.toHaveBeenCalled();

    const mixedText = fakeClient(async () => ASAP_REPLY);
    const mixedTextResponse = await handlePublishExisting(
      mixedText.client,
      args({ mediaKind: 'text', uploadId: undefined, accounts: ['blog-1', 'UC1'], mode: 'asap', publishAt: undefined }),
    );
    expect(mixedTextResponse.isError).toBe(true);
    expect(textOf(mixedTextResponse)).toContain('mediaKind text goes to blogger only; drop the youtube account(s).');
    expect(mixedText.request).not.toHaveBeenCalled();
  });

  it('returns the machine code for an ApiError and plain text otherwise', async () => {
    const coded = fakeClient(async () => {
      throw new ApiError('This video upload is already scheduled.', 'VIDEO_UPLOAD_SCHEDULED', 'media.uploadId', 409);
    });
    const codedResponse = await handlePublishExisting(coded.client, args());
    expect(codedResponse.isError).toBe(true);
    expect(textOf(codedResponse)).toContain('"code":"VIDEO_UPLOAD_SCHEDULED"');
    const plain = fakeClient(async () => {
      throw new Error('boom');
    });
    const plainText = textOf(await handlePublishExisting(plain.client, args()));
    expect(plainText).toMatch(/^Error in publish_video · publish_existing: boom\. Retry with idempotencyKey "[0-9a-f-]{36}" to get the original result instead of publishing again\.$/);
  });

  it('reports schema problems by field without calling the API', async () => {
    const { client, request } = fakeClient(async () => SCHEDULED_REPLY);
    const response = await handlePublishExisting(client, args({ publishAt: undefined }));
    expect(textOf(response)).toBe('Error in publish_video · publish_existing: publishAt: publishAt is required when mode is scheduled.');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('publish_existing tool on both transports', () => {
  async function connect(client: PostEngineerClient, transport: 'stdio' | 'http'): Promise<Client> {
    const server = createPostEngineerMcpServer(client, transport);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcp = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), mcp.connect(clientTransport)]);
    return mcp;
  }

  async function publishProperties(transport: 'stdio' | 'http'): Promise<Record<string, unknown>> {
    const mcp = await connect({} as unknown as PostEngineerClient, transport);
    try {
      const { tools } = await mcp.listTools();
      return (tools.find((tool) => tool.name === 'publish_video')?.inputSchema.properties ?? {}) as Record<string, unknown>;
    } finally {
      await mcp.close();
    }
  }

  it('offers a local image path on stdio, no image bytes anywhere, and no single-provider fields', async () => {
    const stdio = await publishProperties('stdio');
    const http = await publishProperties('http');
    expect(stdio).toHaveProperty('imagePath');
    expect(http).not.toHaveProperty('imagePath');
    for (const properties of [stdio, http]) expect(properties).not.toHaveProperty('imageData');
    for (const properties of [stdio, http]) {
      expect(properties).toHaveProperty('publishAt');
      expect(properties).not.toHaveProperty('startAt');
      expect(properties).not.toHaveProperty('times');
    }
  });

  it('offers thumbnailUploadId on both transports', async () => {
    expect(await publishProperties('stdio')).toHaveProperty('thumbnailUploadId');
    expect(await publishProperties('http')).toHaveProperty('thumbnailUploadId');
  });

  it('describes the remote mediaKind with the signed upload, not a local path', async () => {
    const descriptionOf = (properties: Record<string, unknown>): string =>
      (properties.mediaKind as { description?: string } | undefined)?.description ?? '';
    const stdio = descriptionOf(await publishProperties('stdio'));
    const http = descriptionOf(await publishProperties('http'));
    expect(stdio).toContain('imagePath');
    expect(http).not.toContain('imagePath');
    expect(http).toContain('create_upload');
    expect(http).toContain('mediaKind upload');
  });

  it('invokes publish_existing through the server', async () => {
    const { client, request } = fakeClient(async () => SCHEDULED_REPLY);
    const mcp = await connect(client, 'http');
    try {
      const { personaId: _personaId, ...rest } = args();
      const called = await mcp.callTool({ name: 'publish_video', arguments: { action: 'publish_existing', persona: PERSONA_ID, ...rest } });
      expect(called.isError).toBeFalsy();
      expect(publishBody(request).publishing).toMatchObject({ providers: ['youtube'] });
    } finally {
      await mcp.close();
    }
  });
});

describe('publish_existing first comment', () => {
  it('accepts a first comment up to the limit and rejects one over it', () => {
    expect(PublishExistingSchema.safeParse(args({ firstComment: 'x'.repeat(1000) })).success).toBe(true);
    const over = PublishExistingSchema.safeParse(args({ firstComment: 'x'.repeat(1001) }));
    expect(over.success).toBe(false);
    expect(over.success === false && over.error.issues[0]?.message).toContain('at most 1000');
  });

  it('measures the trimmed comment like the server and sends it trimmed', () => {
    const padded = PublishExistingSchema.safeParse(args({ firstComment: ` ${'x'.repeat(1000)} ` }));
    expect(padded.success).toBe(true);
    expect(padded.success === true && padded.data.firstComment).toBe('x'.repeat(1000));
  });

  const BASE: PublishExistingInput = {
    media: { kind: 'upload', uploadId: '33333333-3333-4333-8333-333333333333' },
    accounts: { youtube: ['UC1'], instagram: ['ig-1'] },
    personaId: PERSONA_ID,
    title: 'T',
    firstComment: 'First!',
    description: 'D',
    mode: 'scheduled',
    publishAt: '2026-12-01T20:00:00',
    timezone: 'UTC',
    idempotencyKey: 'key-1',
  };

  it('sends the first comment in the request body', async () => {
    const withComment = fakeClient(async () => SCHEDULED_REPLY);
    await publishExisting(withComment.client, { ...BASE, firstComment: 'Link in bio' });
    expect(publishBody(withComment.request).firstComment).toBe('Link in bio');
  });

  it('passes the first comment from the tool arguments to the API', async () => {
    const { client, request } = fakeClient(async () => SCHEDULED_REPLY);
    await handlePublishExisting(client, args({ firstComment: 'Link in bio' }));
    expect(publishBody(request).firstComment).toBe('Link in bio');
  });

  it('says what happened to the first comment of each account in the summary and keeps the code in the JSON', async () => {
    const { client } = fakeClient(async () => ({
      ...ASAP_REPLY,
      publishes: [
        {
          provider: 'youtube',
          success: true,
          results: [{ accountId: 'UC1', success: true, videoUrl: 'https://youtu.be/v1', warnings: ['FIRST_COMMENT_RECONNECT_REQUIRED', 'made_up'] }],
        },
        { provider: 'instagram', success: true, results: [{ accountId: 'ig-1', success: true, warnings: ['FIRST_COMMENT_FAILED'] }] },
      ],
    }));
    const text = textOf(await handlePublishExisting(client, args({ mode: 'asap', publishAt: undefined, firstComment: 'Hi' })));
    expect(text).toContain('- UC1: published (https://youtu.be/v1) — FIRST_COMMENT_RECONNECT_REQUIRED: the first comment needs a permission');
    expect(text).toContain('reconnect the account');
    expect(text).toContain('- ig-1: published — FIRST_COMMENT_FAILED: the first comment did not post; the post is still live');
    expect(text).not.toContain('made_up');
    const json = JSON.parse(text.slice(text.lastIndexOf('{"success"'))) as { publishes: Array<{ results: Array<{ warnings?: string[] }> }> };
    expect(json.publishes[0].results[0].warnings).toEqual(['FIRST_COMMENT_RECONNECT_REQUIRED']);
  });
});

describe('publish_existing thumbnail', () => {
  const THUMBNAIL_ID = '44444444-4444-4444-8444-444444444444';
  const BASE_INPUT: PublishExistingInput = {
    media: { kind: 'upload', uploadId: '33333333-3333-4333-8333-333333333333' },
    accounts: { youtube: ['UC1'] },
    personaId: PERSONA_ID,
    title: 'T',
    firstComment: 'First!',
    description: 'D',
    mode: 'scheduled',
    publishAt: '2026-12-01T20:00:00',
    timezone: 'UTC',
    idempotencyKey: 'key-1',
  };

  it('accepts a thumbnail upload id and rejects one that is not a UUID', () => {
    expect(PublishExistingSchema.safeParse(args({ thumbnailUploadId: THUMBNAIL_ID })).success).toBe(true);
    const bad = PublishExistingSchema.safeParse(args({ thumbnailUploadId: 'cover.png' }));
    expect(bad.success).toBe(false);
    expect(JSON.stringify(bad.error?.issues)).toContain('thumbnailUploadId must be a UUID');
  });

  it('sends the thumbnail upload id in the request body and omits it when unset', async () => {
    const withThumbnail = fakeClient(async () => SCHEDULED_REPLY);
    await publishExisting(withThumbnail.client, { ...BASE_INPUT, thumbnailUploadId: THUMBNAIL_ID });
    expect(publishBody(withThumbnail.request).thumbnailUploadId).toBe(THUMBNAIL_ID);
    const without = fakeClient(async () => SCHEDULED_REPLY);
    await publishExisting(without.client, BASE_INPUT);
    expect(publishBody(without.request)).not.toHaveProperty('thumbnailUploadId');
  });

  it('passes the thumbnail upload id from the tool arguments to the API', async () => {
    const { client, request } = fakeClient(async () => SCHEDULED_REPLY);
    const response = await handlePublishExisting(client, args({ thumbnailUploadId: THUMBNAIL_ID }));
    expect(response.isError).toBeUndefined();
    expect(publishBody(request).thumbnailUploadId).toBe(THUMBNAIL_ID);
  });

  it('names a thumbnail warning in the tool text and keeps it in the JSON result', async () => {
    const { client } = fakeClient(async () => ({
      ...ASAP_REPLY,
      publishes: [
        {
          provider: 'youtube',
          success: true,
          results: [{ accountId: 'UC1', success: true, videoUrl: 'https://youtu.be/v1', warnings: ['THUMBNAIL_CHANNEL_UNVERIFIED', 'NOT_A_WARNING'] }],
        },
      ],
    }));
    const response = await handlePublishExisting(client, args({ mode: 'asap', publishAt: undefined, thumbnailUploadId: THUMBNAIL_ID }));
    const text = textOf(response);
    expect(text).toContain('THUMBNAIL_CHANNEL_UNVERIFIED: YouTube refused the custom thumbnail');
    expect(text).toContain('"warnings":["THUMBNAIL_CHANNEL_UNVERIFIED"]');
    expect(text).not.toContain('NOT_A_WARNING');
  });
});
