import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { PostDetail } from '@/lib/api';
import { snapshotPostDetail } from '@/lib/slot-optimistic';

describe('snapshotPostDetail', () => {
  const detail = { post: { id: 'post-1' }, slot: { id: 'slot-a', status: 'scheduled' } } as unknown as PostDetail;

  it('snapshots the cached detail and returns undefined when absent', async () => {
    const client = new QueryClient();
    client.setQueryData(['post-detail', 'slot-a'], detail);

    await expect(snapshotPostDetail(client, 'slot-a')).resolves.toEqual(detail);
    await expect(snapshotPostDetail(client, 'slot-missing')).resolves.toBeUndefined();
  });
});
