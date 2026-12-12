import { describe, expect, it, vi } from 'vitest';

import type { PostEngineerClient } from '../client.js';
import type { PublishExistingInput } from '../client-types.js';
import { publishExisting } from '../client-publish-existing.js';
import type { PublishExistingArgs } from '../publish-existing-shape.js';
import { handlePublishExisting } from '../tools-publish-existing.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) =>
    handler(args),
}));

const COPY_WARNING = {
  code: 'NEAR_DUPLICATE_COPY',
  similarPost: { id: 'slot-old', title: 'Day 5 of bread', similarity: 0.82 },
};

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
  publishes: [{ provider: 'youtube', success: true, results: [{ accountId: 'UC1', success: true, videoUrl: 'https://youtu.be/v1' }] }],
  logId: 'log-1',
};

const HELD_REPLY = {
  success: true,
  mode: 'asap',
  approvalRequired: true,
  slot: { id: 'slot-held', slotAt: '2026-12-01T20:00:00.000Z', status: 'awaiting_approval' },
};

const HELD_PUBLISHED_REPLY = {
  success: true,
  mode: 'asap',
  approvalRequired: false,
  replayed: true,
  slot: { id: 'slot-held', slotAt: '2026-12-01T20:00:00.000Z', status: 'published' },
};

const PERSONA_ID = '33333333-3333-4333-8333-333333333333';

const BASE: PublishExistingInput = {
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

function fakeClient(reply: unknown): PostEngineerClient {
  const client = {
    request: vi.fn(async (path: string): Promise<unknown> => {
      if (path === '/api/media/publish-existing') return reply;
      throw new Error(`unexpected request ${path}`);
    }),
    getHeaders: () => ({ 'Content-Type': 'application/json' }),
    listSocialAccounts: vi.fn(async () => ({
      authenticated: true,
      refreshPending: false,
      accounts: [{ provider: 'youtube', recordId: 'rec-1', channelId: 'UC1', channelName: 'Maria Cooks' }],
    })),
    listPersonas: vi.fn(async () => ({ personas: [] })),
  };
  return client as unknown as PostEngineerClient;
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
    noPrompt: true,
    publishAt: '2026-12-01T20:00:00',
    timezone: 'UTC',
    ...overrides,
  };
}

function textOf(response: { content: Array<{ type: string; text?: string }> }): string {
  const block = response.content[0];
  return block?.type === 'text' && typeof block.text === 'string' ? block.text : '';
}

describe('publishExisting near-duplicate copy warning', () => {
  it.each([
    ['scheduled', SCHEDULED_REPLY],
    ['asap', ASAP_REPLY],
    ['held', HELD_REPLY],
    ['held replay', HELD_PUBLISHED_REPLY],
  ])('keeps the warning on a %s result', async (_label, reply) => {
    const result = await publishExisting(fakeClient({ ...reply, warnings: [COPY_WARNING] }), BASE);
    expect('warnings' in result ? result.warnings : undefined).toEqual([COPY_WARNING]);
  });

  it('keeps a reconnect warning next to a copy warning and drops malformed copy warnings', async () => {
    const reconnect = { code: 'account_needs_reconnect', accounts: [{ provider: 'youtube', accountId: 'UC1' }] };
    const result = await publishExisting(
      fakeClient({
        ...SCHEDULED_REPLY,
        warnings: [
          reconnect,
          COPY_WARNING,
          { code: 'NEAR_DUPLICATE_COPY', similarPost: { id: '', title: null, similarity: 0.9 } },
          { code: 'NEAR_DUPLICATE_COPY', similarPost: { id: 'x', title: null, similarity: 2 } },
          { code: 'NEAR_DUPLICATE_COPY' },
        ],
      }),
      BASE,
    );
    expect(result.mode === 'scheduled' ? result.warnings : undefined).toEqual([reconnect, COPY_WARNING]);
  });

  it('leaves warnings out of an asap result without any', async () => {
    const result = await publishExisting(fakeClient(ASAP_REPLY), { ...BASE, mode: 'asap', publishAt: undefined });
    expect(result).not.toHaveProperty('warnings');
  });
});

describe('publish_existing tool text', () => {
  it('names the similar post on a scheduled post and keeps the warning in the JSON', async () => {
    const text = textOf(await handlePublishExisting(fakeClient({ ...SCHEDULED_REPLY, warnings: [COPY_WARNING] }), args()));
    expect(text).toContain('Scheduled existing upload');
    expect(text).toContain('Warning NEAR_DUPLICATE_COPY: the title and description are 82% similar to post slot-old ("Day 5 of bread") of the same persona.');
    expect(text).toContain('"warnings":[{"code":"NEAR_DUPLICATE_COPY"');
  });

  it('names the similar post on a published post', async () => {
    const response = await handlePublishExisting(
      fakeClient({ ...ASAP_REPLY, warnings: [{ ...COPY_WARNING, similarPost: { id: 'slot-old', title: null, similarity: 0.6 } }] }),
      args({ mode: 'asap', publishAt: undefined, timezone: undefined }),
    );
    const text = textOf(response);
    expect(response.isError).toBeUndefined();
    expect(text).toContain('Published existing upload');
    expect(text).toContain('Warning NEAR_DUPLICATE_COPY: the title and description are 60% similar to post slot-old of the same persona.');
    expect(text).toContain('"warnings":[');
  });

  it('names the similar post on a held post', async () => {
    const text = textOf(
      await handlePublishExisting(
        fakeClient({ ...HELD_REPLY, warnings: [COPY_WARNING] }),
        args({ mode: 'asap', publishAt: undefined, timezone: undefined }),
      ),
    );
    expect(text).toContain('Held existing upload for approval');
    expect(text).toContain('Warning NEAR_DUPLICATE_COPY');
  });

  it('names the similar post on a held replay whose slot already published', async () => {
    const text = textOf(
      await handlePublishExisting(
        fakeClient({ ...HELD_PUBLISHED_REPLY, warnings: [COPY_WARNING] }),
        args({ mode: 'asap', publishAt: undefined, timezone: undefined }),
      ),
    );
    expect(text).toContain('This hold was already published; nothing new was posted.');
    expect(text).toContain('Warning NEAR_DUPLICATE_COPY: the title and description are 82% similar to post slot-old ("Day 5 of bread") of the same persona.');
    expect(text).toContain('"warnings":[{"code":"NEAR_DUPLICATE_COPY"');
  });

  it('prints no warning line without warnings', async () => {
    const text = textOf(await handlePublishExisting(fakeClient(SCHEDULED_REPLY), args()));
    expect(text).not.toContain('Warning');
    expect(text).not.toContain('"warnings"');
  });
});
