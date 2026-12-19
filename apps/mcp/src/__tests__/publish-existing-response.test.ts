import { describe, expect, it, vi } from 'vitest';

import type { PostEngineerClient } from '../client.js';
import type { PublishExistingInput } from '../client-types.js';
import { publishExisting } from '../client-publish-existing.js';

const PERSONA_ID = '11111111-2222-4333-8444-555555555555';
const UPLOAD_ID = '33333333-3333-4333-8333-333333333333';

const BASE: PublishExistingInput = {
  media: { kind: 'upload', uploadId: UPLOAD_ID },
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

function clientReturning(reply: unknown): PostEngineerClient {
  return {
    request: vi.fn(async () => reply),
    getHeaders: () => ({ 'Content-Type': 'application/json' }),
  } as unknown as PostEngineerClient;
}

describe('publishExisting response narrowing', () => {
  it('refuses a reply that names no mode', async () => {
    await expect(publishExisting(clientReturning({ success: true }), BASE)).rejects.toThrow(
      /Malformed publish-existing response/,
    );
  });

  it('refuses a scheduled reply without a schedule id', async () => {
    await expect(
      publishExisting(clientReturning({ mode: 'scheduled', success: true, schedule: {}, slots: [] }), BASE),
    ).rejects.toThrow(/Malformed publish-existing response/);
  });

  it('refuses a scheduled reply with a slot it cannot read', async () => {
    await expect(
      publishExisting(
        clientReturning({ mode: 'scheduled', success: true, schedule: { id: 'sched-1' }, slots: [{ id: 1 }] }),
        BASE,
      ),
    ).rejects.toThrow(/Malformed publish-existing response/);
  });

  it('refuses an asap reply without publishes or a log id', async () => {
    await expect(publishExisting(clientReturning({ mode: 'asap', success: true }), BASE)).rejects.toThrow(
      /Malformed publish-existing response/,
    );
  });

  it('reads a queued asap reply as the slot waiting to publish', async () => {
    const slot = { id: 'slot-1', slotAt: '2026-12-01T20:00:00Z', status: 'ready' };

    await expect(
      publishExisting(clientReturning({ mode: 'asap', success: true, status: 'queued', slot }), BASE),
    ).resolves.toEqual({ mode: 'asap', success: true, replayed: false, queued: true, slot });
  });

  it('refuses a queued asap reply with a slot it cannot read', async () => {
    await expect(
      publishExisting(clientReturning({ mode: 'asap', success: true, status: 'queued', slot: { id: 'slot-1' } }), BASE),
    ).rejects.toThrow(/Malformed publish-existing response/);
  });
});
