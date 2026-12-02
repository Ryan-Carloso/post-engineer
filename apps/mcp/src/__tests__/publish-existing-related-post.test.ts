import { describe, expect, it, vi } from 'vitest';

import type { PostEngineerClient } from '../client.js';
import type { PublishExistingInput } from '../client-types.js';
import { publishExisting } from '../client-publish-existing.js';
import { PublishExistingSchema, type PublishExistingArgs } from '../publish-existing-shape.js';

const LONG_ID = '44444444-4444-4444-8444-444444444444';

const SCHEDULED_REPLY = {
  success: true,
  mode: 'scheduled',
  replayed: false,
  schedule: { id: 'sched-1' },
  slots: [{ id: 'slot-1', slot_at: '2026-12-01T20:00:00.000Z', title: 'T', status: 'ready' }],
};

const BASE: PublishExistingInput = {
  media: { kind: 'upload', uploadId: '33333333-3333-4333-8333-333333333333' },
  accounts: { youtube: ['UC1'] },
  title: 'T',
  description: 'D',
  mode: 'scheduled',
  publishAt: '2026-12-01T20:00:00',
  timezone: 'UTC',
  idempotencyKey: 'key-1',
};

function args(overrides: Partial<PublishExistingArgs> = {}): PublishExistingArgs {
  return {
    mediaKind: 'upload',
    uploadId: '33333333-3333-4333-8333-333333333333',
    accounts: ['UC1'],
    title: 'T',
    description: 'D',
    mode: 'scheduled',
    publishAt: '2026-12-01T20:00:00',
    timezone: 'UTC',
    noPrompt: true,
    ...overrides,
  };
}

function sentBody(input: PublishExistingInput): Promise<Record<string, unknown>> {
  const request = vi.fn(async () => SCHEDULED_REPLY);
  const client = {
    request,
    getHeaders: () => ({ 'Content-Type': 'application/json' }),
  } as unknown as PostEngineerClient;
  return publishExisting(client, input).then(() => {
    const call = request.mock.calls[0] as unknown as [string, { body: string }];
    return JSON.parse(call[1].body) as Record<string, unknown>;
  });
}

describe('publish_existing relatedPostId', () => {
  it('sends relatedPostId to the API when given', async () => {
    expect(await sentBody({ ...BASE, relatedPostId: LONG_ID })).toMatchObject({ relatedPostId: LONG_ID });
  });

  it('omits relatedPostId when not given', async () => {
    expect(await sentBody(BASE)).not.toHaveProperty('relatedPostId');
  });

  it('accepts a UUID with a scheduled post', () => {
    expect(PublishExistingSchema.safeParse(args({ relatedPostId: LONG_ID })).success).toBe(true);
  });

  it('rejects a value that is not a UUID', () => {
    const parsed = PublishExistingSchema.safeParse(args({ relatedPostId: 'the long one' }));
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain('relatedPostId must be a UUID');
  });

  it('rejects relatedPostId with mode asap', () => {
    const parsed = PublishExistingSchema.safeParse(args({ mode: 'asap', publishAt: undefined, relatedPostId: LONG_ID }));
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain('relatedPostId must not be set when mode is asap');
  });
});
