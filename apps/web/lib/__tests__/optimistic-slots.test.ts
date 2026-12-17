import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  applyOptimisticSlotPatch,
  prepareOptimisticSlot,
  restoreOptimisticSlot,
} from '../optimistic-slots';

const SLOT = {
  id: 'slot-1',
  scheduleId: 'schedule-1',
  slotAt: '2030-06-01T10:00:00.000Z',
  status: 'awaiting_approval',
  title: 'Old title',
  description: 'Old description',
  error: null,
};

function seededClient(): QueryClient {
  const client = new QueryClient();
  client.setQueryData(['schedule-status', 'default'], {
    upcoming: [SLOT],
    recent: [{ ...SLOT, id: 'slot-2', status: 'published', slotAt: '2030-05-01T10:00:00.000Z' }],
    hasAnyPost: true,
    awaitingCount: 1,
  });
  client.setQueryData(['schedule-range', '2030-06', 'from', 'to'], {
    slots: [SLOT],
    truncated: false,
  });
  client.setQueryData(['post-detail', 'slot-1'], {
    slot: { ...SLOT, firstComment: null },
    schedule: { id: 'schedule-1' },
  });
  return client;
}

describe('optimistic slot caches', () => {
  it('patches status, range and post detail immediately and restores the snapshot', async () => {
    const client = seededClient();
    const snapshot = await prepareOptimisticSlot(client, 'slot-1');
    applyOptimisticSlotPatch(client, 'slot-1', {
      title: 'New title',
      description: 'New description',
      status: 'ready',
      slotAt: '2030-06-02T10:00:00.000Z',
    });
    const status = client.getQueryData(['schedule-status', 'default']) as {
      upcoming: Array<typeof SLOT>;
      recent: Array<typeof SLOT>;
      awaitingCount: number;
    };
    expect(status.upcoming[0]).toMatchObject({
      title: 'New title',
      description: 'New description',
      status: 'ready',
      slotAt: '2030-06-02T10:00:00.000Z',
    });
    expect(status.awaitingCount).toBe(0);
    expect(status.recent[0]?.id).toBe('slot-2');
    const range = client.getQueryData(['schedule-range', '2030-06', 'from', 'to']) as {
      slots: Array<typeof SLOT>;
    };
    expect(range.slots[0]).toMatchObject({ title: 'New title', status: 'ready' });
    const detail = client.getQueryData(['post-detail', 'slot-1']) as {
      slot: typeof SLOT;
    };
    expect(detail.slot).toMatchObject({
      title: 'New title',
      description: 'New description',
      status: 'ready',
      slotAt: '2030-06-02T10:00:00.000Z',
    });
    restoreOptimisticSlot(client, snapshot);
    expect((client.getQueryData(['schedule-status', 'default']) as { upcoming: Array<typeof SLOT> }).upcoming[0]).toEqual(SLOT);
    expect((client.getQueryData(['schedule-range', '2030-06', 'from', 'to']) as { slots: Array<typeof SLOT> }).slots[0]).toEqual(SLOT);
    expect((client.getQueryData(['post-detail', 'slot-1']) as { slot: typeof SLOT }).slot).toMatchObject(SLOT);
  });

  it('removes a cancelled or deleted slot from lists and clears the detail on delete', async () => {
    const cancelled = seededClient();
    applyOptimisticSlotPatch(cancelled, 'slot-1', { status: 'cancelled' });
    const statusAfterCancel = cancelled.getQueryData(['schedule-status', 'default']) as {
      upcoming: Array<typeof SLOT>;
      awaitingCount: number;
    };
    expect(statusAfterCancel.upcoming).toEqual([]);
    expect(statusAfterCancel.awaitingCount).toBe(0);
    expect((cancelled.getQueryData(['schedule-range', '2030-06', 'from', 'to']) as { slots: unknown[] }).slots).toEqual([]);
    expect((cancelled.getQueryData(['post-detail', 'slot-1']) as { slot: { status: string } }).slot.status).toBe('cancelled');
    const deleting = seededClient();
    const originalDetail = deleting.getQueryData(['post-detail', 'slot-1']);
    applyOptimisticSlotPatch(deleting, 'slot-1', {}, { remove: true, removeDetail: false });
    expect((deleting.getQueryData(['schedule-status', 'default']) as { upcoming: unknown[] }).upcoming).toEqual([]);
    expect((deleting.getQueryData(['schedule-range', '2030-06', 'from', 'to']) as { slots: unknown[] }).slots).toEqual([]);
    expect(deleting.getQueryData(['post-detail', 'slot-1'])).toBe(originalDetail);
    const deleted = seededClient();
    applyOptimisticSlotPatch(deleted, 'slot-1', {}, { remove: true });
    expect(deleted.getQueryData(['post-detail', 'slot-1'])).toBeNull();
  });

  it('raises hasPublishing for a listed publishing slot and keeps the server signal otherwise', () => {
    const raising = seededClient();
    const raisingData = raising.getQueryData(['schedule-status', 'default']) as Record<string, unknown>;
    raising.setQueryData(['schedule-status', 'default'], { ...raisingData, hasPublishing: false });
    applyOptimisticSlotPatch(raising, 'slot-1', { status: 'publishing' });
    expect((raising.getQueryData(['schedule-status', 'default']) as { hasPublishing?: boolean }).hasPublishing).toBe(true);
    const keeping = seededClient();
    const keepingData = keeping.getQueryData(['schedule-status', 'default']) as Record<string, unknown>;
    keeping.setQueryData(['schedule-status', 'default'], { ...keepingData, hasPublishing: true });
    applyOptimisticSlotPatch(keeping, 'slot-1', { title: 'Still publishing elsewhere' });
    expect((keeping.getQueryData(['schedule-status', 'default']) as { hasPublishing?: boolean }).hasPublishing).toBe(true);
  });

  it('clears the old failure presentation on a retry patch, in lists and in the detail', () => {
    const client = seededClient();
    const failure = { provider: 'youtube', accountId: 'c1', code: 'publish_unknown', status: 'failed', requiresUser: false, notice: 'raw' };
    const notice = { provider: 'youtube', accountId: 'c1', code: 'token_expired', requiresUser: true, notice: 'raw' };
    client.setQueryData(['schedule-status', 'default'], {
      upcoming: [{ ...SLOT, status: 'failed', error: 'boom', providerFailures: [failure], userNotices: [notice] }],
      recent: [],
      hasAnyPost: true,
    });
    client.setQueryData(['schedule-range', '2030-06', 'from', 'to'], {
      slots: [{ ...SLOT, status: 'failed', error: 'boom', providerFailures: [failure], userNotices: [notice] }],
      truncated: false,
    });
    client.setQueryData(['post-detail', 'slot-1'], {
      slot: {
        ...SLOT,
        status: 'failed',
        error: 'boom',
        firstComment: null,
        providerFailures: [failure],
        userNotices: [notice],
        retry: 'available',
        commentWarnings: [{ provider: 'youtube', accountId: 'c1', code: 'FIRST_COMMENT_FAILED' }],
      },
      schedule: { id: 'schedule-1' },
    });

    applyOptimisticSlotPatch(client, 'slot-1', {
      status: 'ready',
      error: null,
      providerFailures: [],
      userNotices: [],
      retry: null,
      commentWarnings: [],
    });

    const listed = (client.getQueryData(['schedule-status', 'default']) as { upcoming: Array<Record<string, unknown>> }).upcoming[0];
    expect(listed).toMatchObject({ status: 'ready', error: null, providerFailures: [], userNotices: [] });
    const ranged = (client.getQueryData(['schedule-range', '2030-06', 'from', 'to']) as { slots: Array<Record<string, unknown>> }).slots[0];
    expect(ranged).toMatchObject({ status: 'ready', providerFailures: [], userNotices: [] });
    expect((client.getQueryData(['post-detail', 'slot-1']) as { slot: Record<string, unknown> }).slot).toMatchObject({
      status: 'ready',
      error: null,
      providerFailures: [],
      userNotices: [],
      retry: null,
      commentWarnings: [],
    });
  });

  it('leaves caches untouched when the slot is absent', () => {
    const client = seededClient();
    const before = client.getQueryData(['schedule-status', 'default']);
    applyOptimisticSlotPatch(client, 'missing-slot', { title: 'Nope' });
    expect(client.getQueryData(['schedule-status', 'default'])).toBe(before);
  });
});
