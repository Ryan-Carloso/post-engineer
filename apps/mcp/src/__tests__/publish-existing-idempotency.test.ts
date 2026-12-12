import { describe, expect, it, vi } from 'vitest';

import type { PostEngineerClient } from '../client.js';
import type { PublishExistingArgs } from '../publish-existing-shape.js';
import { handlePublishExisting } from '../tools-publish-existing.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) =>
    handler(args),
}));

const PERSONA_ID = '11111111-2222-4333-8444-555555555555';
const UPLOAD_ID = '33333333-3333-4333-8333-333333333333';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REPLY = {
  success: true,
  mode: 'scheduled',
  replayed: false,
  schedule: { id: 'sched-1' },
  slots: [{ id: 'slot-1', slot_at: '2026-12-01T20:00:00.000Z', title: 'T', status: 'ready' }],
};

function harness(): { client: PostEngineerClient; bodies: () => Array<Record<string, unknown>> } {
  const bodies: Array<Record<string, unknown>> = [];
  const request = vi.fn(async (path: string, init: RequestInit) => {
    if (path !== '/api/media/publish-existing') throw new Error(`unexpected request ${path}`);
    bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return REPLY;
  });
  const client = {
    request,
    getHeaders: () => ({ 'Content-Type': 'application/json' }),
    listSocialAccounts: vi.fn(async () => ({
      authenticated: true,
      refreshPending: false,
      accounts: [{ provider: 'youtube', recordId: 'rec-1', channelId: 'UC1', channelName: 'Maria Cooks' }],
    })),
    listPersonas: vi.fn(async () => ({ personas: [] })),
  };
  return { client: client as unknown as PostEngineerClient, bodies: () => bodies };
}

function args(overrides: Partial<PublishExistingArgs> = {}): PublishExistingArgs {
  return {
    mediaKind: 'upload',
    uploadId: UPLOAD_ID,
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

describe('publish_existing idempotency', () => {
  it('sends the key the caller gave, so a retry replays instead of queueing a second slot', async () => {
    const { client, bodies } = harness();

    await handlePublishExisting(client, args({ idempotencyKey: 'retry-1' }));

    expect(bodies()).toHaveLength(1);
    expect(bodies()[0].idempotencyKey).toBe('retry-1');
  });

  it('mints a key when the caller gives none, and a different one for each call', async () => {
    const { client, bodies } = harness();

    await handlePublishExisting(client, args());
    await handlePublishExisting(client, args());

    const [first, second] = bodies();
    expect(String(first.idempotencyKey)).toMatch(UUID);
    expect(String(second.idempotencyKey)).toMatch(UUID);
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
  });
});
