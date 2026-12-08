import { HttpStatusError } from '@/lib/errors';

const MEDIA_GONE_CODES = new Set([
  'VIDEO_UPLOAD_CONSUMED',
  'VIDEO_UPLOAD_NOT_FOUND',
  'VIDEO_UPLOAD_FILE_MISSING',
]);

type ApproveFailureSurface = 'review' | 'detail';

type ApproveFailureMessageKey =
  | 'posts.reviewMediaGone'
  | 'posts.approvalMediaGone'
  | 'posts.approvalExpired'
  | 'posts.approvalApproveError';

export function approveFailureKey(error: unknown, surface: ApproveFailureSurface): ApproveFailureMessageKey {
  if (!(error instanceof HttpStatusError)) return 'posts.approvalApproveError';
  if (typeof error.code === 'string' && MEDIA_GONE_CODES.has(error.code)) {
    return surface === 'review' ? 'posts.reviewMediaGone' : 'posts.approvalMediaGone';
  }
  if (error.code === 'SLOT_EXPIRED') return 'posts.approvalExpired';
  return 'posts.approvalApproveError';
}

export function reviewCardFailureKey(
  failure: { slotId: string; decision: 'approve' | 'reject'; error: unknown } | null,
  activeSlotId: string,
): ApproveFailureMessageKey | 'posts.reviewError' | null {
  if (failure === null) return null;
  if (failure.decision === 'approve' && failure.slotId === activeSlotId) {
    return approveFailureKey(failure.error, 'review');
  }
  return 'posts.reviewError';
}
