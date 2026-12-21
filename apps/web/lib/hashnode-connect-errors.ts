import { HashnodeError } from '@/lib/errors';
import { ERROR_CODES, type ErrorCode } from '@/lib/error-codes';

export interface HashnodeConnectFailure {
  status: number;
  code: ErrorCode;
}

export function hashnodeConnectFailure(error: unknown): HashnodeConnectFailure {
  if (error instanceof HashnodeError) {
    switch (error.code) {
      case 'unauthorized':
        return { status: 401, code: ERROR_CODES.HASHNODE_TOKEN_REJECTED };
      case 'plan_required':
        return { status: 422, code: ERROR_CODES.HASHNODE_PLAN_REQUIRED };
      case 'publication_permission':
        return { status: 403, code: ERROR_CODES.HASHNODE_PUBLICATION_PERMISSION_DENIED };
      case 'publication_not_found':
        return { status: 404, code: ERROR_CODES.HASHNODE_PUBLICATION_NOT_FOUND };
      case 'rate_limited':
        return { status: 429, code: ERROR_CODES.HASHNODE_RATE_LIMITED };
      case 'content_rejected':
        return { status: 400, code: ERROR_CODES.VALIDATION_FAILED };
      case 'transient':
        return { status: 503, code: ERROR_CODES.HASHNODE_CONNECT_FAILED };
      case 'api_error':
      case 'redirect_blocked':
      case 'publish_unknown':
        return { status: 502, code: ERROR_CODES.HASHNODE_CONNECT_FAILED };
    }
  }
  return { status: 500, code: ERROR_CODES.INTERNAL_ERROR };
}
