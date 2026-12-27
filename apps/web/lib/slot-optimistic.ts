import type { QueryClient } from '@tanstack/react-query';
import type { PostDetail } from './api';

const SLOT_LIST_PREFIXES: Array<readonly [string]> = [['schedule-status'], ['schedule-range']];

export async function snapshotPostDetail(
  queryClient: QueryClient,
  slotId: string,
): Promise<PostDetail | undefined> {
  await queryClient.cancelQueries({ queryKey: ['post-detail', slotId] });
  for (const prefix of SLOT_LIST_PREFIXES) {
    await queryClient.cancelQueries({ queryKey: prefix });
  }
  return queryClient.getQueryData<PostDetail>(['post-detail', slotId]);
}
