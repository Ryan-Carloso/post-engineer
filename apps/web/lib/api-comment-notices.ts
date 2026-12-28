import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { parseJsonBody, throwForBadResponse } from './api-response';
import type { SocialProvider } from '@/lib/contracts/providers';

export interface CommentNotice {
  id: string;
  postId: string;
  provider: SocialProvider;
  title: string | null;
  count: number;
  url: string | null;
}

interface NoticesResponse {
  success: boolean;
  notices?: CommentNotice[];
}

const COMMENT_NOTICES_KEY = ['comment-notices'] as const;
const REFRESH_MS = 60 * 60 * 1000;

async function fetchCommentNotices(): Promise<CommentNotice[]> {
  const response = await fetch('/api/comment-notices');
  if (!response.ok) await throwForBadResponse(response, 'Failed to load new comments');
  const data = await parseJsonBody<NoticesResponse>(response);
  if (!data?.success || !Array.isArray(data.notices)) throw new Error('Failed to load new comments');
  return data.notices;
}

export function useCommentNoticesQuery() {
  return useQuery<CommentNotice[]>({
    queryKey: COMMENT_NOTICES_KEY,
    queryFn: fetchCommentNotices,
    staleTime: 60_000,
    refetchInterval: REFRESH_MS,
  });
}

export function useCommentSeenMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (noticeId: string) => {
      const response = await fetch('/api/comment-notices/seen', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ noticeId }),
      });
      if (!response.ok) await throwForBadResponse(response, 'Failed to mark as seen');
    },
    onMutate: async (noticeId) => {
      await queryClient.cancelQueries({ queryKey: COMMENT_NOTICES_KEY });
      const previous = queryClient.getQueryData<CommentNotice[]>(COMMENT_NOTICES_KEY);
      queryClient.setQueryData<CommentNotice[]>(COMMENT_NOTICES_KEY, (notices) => notices?.filter((notice) => notice.id !== noticeId));
      return { previous };
    },
    onError: (_error, _noticeId, context) => {
      if (context?.previous !== undefined) queryClient.setQueryData(COMMENT_NOTICES_KEY, context.previous);
    },
  });
}
