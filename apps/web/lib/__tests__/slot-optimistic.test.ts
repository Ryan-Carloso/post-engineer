import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { PostDetail } from '@/lib/api';
import {
  patchPostDetailSlot,
  patchSlotLists,
  removeSlotFromLists,
  restorePostDetail,
  restoreSlotLists,
  snapshotPostDetail,
} from '@/lib/slot-optimistic';

const SLOT_A = { id: 'slot-a', status: 'scheduled', title: 'A' };
const SLOT_B = { id: 'slot-b', status: 'scheduled', title: 'B' };

function clientWithLists(): QueryClient {
  const client = new QueryClient();
  client.setQueryData(['schedule-status'], [SLOT_A, SLOT_B]);
  client.setQueryData(['schedule-range', '2026-01-01', '2026-01-31'], [SLOT_B, SLOT_A]);
  return client;
}

describe('patchSlotLists', () => {
  it('patches only the matching slot in every list and returns the snapshot', () => {
    const client = clientWithLists();
    const snapshot = patchSlotLists(client, 'slot-a', { status: 'publishing' });

    expect(client.getQueryData(['schedule-status'])).toEqual([
      { ...SLOT_A, status: 'publishing' },
      SLOT_B,
    ]);
    expect(client.getQueryData(['schedule-range', '2026-01-01', '2026-01-31'])).toEqual([
      SLOT_B,
      { ...SLOT_A, status: 'publishing' },
    ]);
    expect(snapshot).toEqual([
      [['schedule-status'], [SLOT_A, SLOT_B]],
      [['schedule-range', '2026-01-01', '2026-01-31'], [SLOT_B, SLOT_A]],
    ]);
  });

  it('skips non-array query data and passes primitives, null and id-less entries through', () => {
    const client = new QueryClient();
    client.setQueryData(['schedule-status'], { not: 'a list' });
    const entries: unknown[] = [42, 'text', null, true, { title: 'no id' }, SLOT_A];
    client.setQueryData(['schedule-range', 'week'], entries);

    const snapshot = patchSlotLists(client, 'slot-a', { status: 'failed' });

    expect(client.getQueryData(['schedule-status'])).toEqual({ not: 'a list' });
    expect(client.getQueryData(['schedule-range', 'week'])).toEqual([
      42,
      'text',
      null,
      true,
      { title: 'no id' },
      { ...SLOT_A, status: 'failed' },
    ]);
    expect(snapshot).toEqual([[['schedule-range', 'week'], entries]]);
  });

  it('does not patch an entry whose id only matches after coercion', () => {
    const client = new QueryClient();
    client.setQueryData(['schedule-status'], [{ id: 7, status: 'scheduled' }]);

    patchSlotLists(client, '7', { status: 'publishing' });

    expect(client.getQueryData(['schedule-status'])).toEqual([{ id: 7, status: 'scheduled' }]);
  });
});

describe('removeSlotFromLists', () => {
  it('removes only the matching slot from every list and returns the snapshot', () => {
    const client = clientWithLists();
    const snapshot = removeSlotFromLists(client, 'slot-a');

    expect(client.getQueryData(['schedule-status'])).toEqual([SLOT_B]);
    expect(client.getQueryData(['schedule-range', '2026-01-01', '2026-01-31'])).toEqual([SLOT_B]);
    expect(snapshot).toHaveLength(2);
  });

  it('keeps primitives, null and id-less entries and skips non-array data', () => {
    const client = new QueryClient();
    client.setQueryData(['schedule-status'], 'not a list');
    client.setQueryData(['schedule-range', 'week'], [42, null, { title: 'no id' }, SLOT_A, SLOT_B]);

    removeSlotFromLists(client, 'slot-a');

    expect(client.getQueryData(['schedule-status'])).toEqual('not a list');
    expect(client.getQueryData(['schedule-range', 'week'])).toEqual([42, null, { title: 'no id' }, SLOT_B]);
  });
});

describe('restoreSlotLists', () => {
  it('restores every snapshotted query', () => {
    const client = clientWithLists();
    const snapshot = patchSlotLists(client, 'slot-a', { status: 'publishing' });
    removeSlotFromLists(client, 'slot-b');

    restoreSlotLists(client, snapshot);

    expect(client.getQueryData(['schedule-status'])).toEqual([SLOT_A, SLOT_B]);
    expect(client.getQueryData(['schedule-range', '2026-01-01', '2026-01-31'])).toEqual([SLOT_B, SLOT_A]);
  });

  it('does nothing for an undefined snapshot', () => {
    const client = clientWithLists();
    restoreSlotLists(client, undefined);
    expect(client.getQueryData(['schedule-status'])).toEqual([SLOT_A, SLOT_B]);
  });
});

describe('post detail slot patching', () => {
  const detail = { post: { id: 'post-1' }, slot: { id: 'slot-a', status: 'scheduled' } } as unknown as PostDetail;

  it('patches the slot and keeps the rest of the detail', () => {
    const client = new QueryClient();
    client.setQueryData(['post-detail', 'slot-a'], detail);

    patchPostDetailSlot(client, 'slot-a', (slot) => ({ ...slot, status: 'publishing' }));

    expect(client.getQueryData(['post-detail', 'slot-a'])).toEqual({
      post: { id: 'post-1' },
      slot: { id: 'slot-a', status: 'publishing' },
    });
  });

  it('does not create a detail when none is cached', () => {
    const client = new QueryClient();
    patchPostDetailSlot(client, 'slot-a', (slot) => ({ ...slot, status: 'publishing' }));
    expect(client.getQueryData(['post-detail', 'slot-a'])).toBeUndefined();
  });

  it('restores a snapshot and ignores an undefined snapshot', () => {
    const client = new QueryClient();
    client.setQueryData(['post-detail', 'slot-a'], { ...detail, slot: { id: 'slot-a', status: 'failed' } });

    restorePostDetail(client, 'slot-a', undefined);
    expect(client.getQueryData<PostDetail>(['post-detail', 'slot-a'])?.slot.status).toBe('failed');

    restorePostDetail(client, 'slot-a', detail);
    expect(client.getQueryData(['post-detail', 'slot-a'])).toEqual(detail);
  });

  it('snapshots the cached detail and returns undefined when absent', async () => {
    const client = new QueryClient();
    client.setQueryData(['post-detail', 'slot-a'], detail);

    await expect(snapshotPostDetail(client, 'slot-a')).resolves.toEqual(detail);
    await expect(snapshotPostDetail(client, 'slot-missing')).resolves.toBeUndefined();
  });
});
