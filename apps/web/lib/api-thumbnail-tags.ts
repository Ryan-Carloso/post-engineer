'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import type { PostDetail } from './api';
import { setThumbnailTags, type PostThumbnailTags, type ThumbnailTags } from './contracts/thumbnail-tags';

const SAVE_FAILED = 'Failed to save the thumbnail tags';

async function saveThumbnailTags(postId: string, tags: ThumbnailTags): Promise<PostThumbnailTags> {
  const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/thumbnail-tags`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags }),
  });
  if (!response.ok) await throwForBadResponse(response, SAVE_FAILED);
  const parsed = setThumbnailTags.response.safeParse(await parseJsonBody<unknown>(response));
  if (!parsed.success) throw new Error(SAVE_FAILED);
  return parsed.data.thumbnailTags;
}

function withTags(detail: PostDetail | null | undefined, thumbnailTags: PostThumbnailTags): PostDetail | null | undefined {
  return detail === null || detail === undefined ? detail : { ...detail, slot: { ...detail.slot, thumbnailTags } };
}

export function useSaveThumbnailTagsMutation(postId: string, detailId: string = postId) {
  const queryClient = useQueryClient();
  const queryKey = ['post-detail', detailId];
  return useMutation({
    mutationFn: (tags: ThumbnailTags) => saveThumbnailTags(postId, tags),
    onMutate: async (tags) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<PostDetail | null>(queryKey);
      queryClient.setQueryData<PostDetail | null | undefined>(queryKey, (detail) =>
        withTags(detail, { tags, source: 'owner', updatedAt: new Date().toISOString() }),
      );
      return { previous };
    },
    onError: (_error, _tags, snapshot) => {
      if (snapshot !== undefined) queryClient.setQueryData(queryKey, snapshot.previous);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<PostDetail | null | undefined>(queryKey, (detail) => withTags(detail, saved));
    },
  });
}
