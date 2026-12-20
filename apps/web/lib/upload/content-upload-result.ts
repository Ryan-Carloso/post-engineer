import type { FirstCommentWarningCode } from '@/lib/contracts/first-comment';
import type { ThumbnailWarningCode } from '@/lib/contracts/thumbnail';
import type { SocialProvider } from '@/lib/types';
import type { PendingRemote } from '@/lib/upload/remote-work';

type PublishWarningCode = FirstCommentWarningCode | ThumbnailWarningCode;

export interface ContentUploadAccountResult {
  accountId: string;
  success: boolean;
  videoId?: string;
  videoUrl?: string;
  uploadDuration?: string;
  postId?: string;
  mediaId?: string;
  permalink?: string;
  error?: string;
  errorCode?: string;
  detail?: string;
  idempotencyKey?: string;
  retryAfterSeconds?: number;
  warnings?: PublishWarningCode[];
  pendingRemote?: PendingRemote;
}

interface ContentUploadSuccess {
  success: true;
  provider: SocialProvider;
  results: ContentUploadAccountResult[];
  logId: string;
}

interface ContentUploadFailure {
  success: false;
  error: string;
  errorType: string;
  logId: string;
  suggestions?: string[];
}

export type ContentUploadResponse = ContentUploadSuccess | ContentUploadFailure;
