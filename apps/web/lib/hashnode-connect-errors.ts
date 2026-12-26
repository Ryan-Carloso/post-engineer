import type { NextResponse } from 'next/server';
import { routeErrorResponse } from '@/lib/api-error';
import { HashnodeError } from '@/lib/errors';
import { ERROR_CODES, errorMessage, type ErrorCode } from '@/lib/error-codes';

interface HashnodeConnectFailure {
  status: number;
  code: ErrorCode;
}

function hashnodeConnectFailure(error: unknown): HashnodeConnectFailure {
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

export function hashnodeConnectErrorResponse(error: unknown, route: string, userId: string): NextResponse {
  const failure = hashnodeConnectFailure(error);
  switch (failure.status) {
    case 400:
      return routeErrorResponse(400, errorMessage(failure.code), route, { cause: error, code: failure.code, metadata: { user_id: userId }, field: 'pat' });
    case 401:
      return routeErrorResponse(401, errorMessage(failure.code), route, { cause: error, code: failure.code, metadata: { user_id: userId } });
    case 403:
      return routeErrorResponse(403, errorMessage(failure.code), route, { cause: error, code: failure.code, metadata: { user_id: userId } });
    case 404:
      return routeErrorResponse(404, errorMessage(failure.code), route, { cause: error, code: failure.code, metadata: { user_id: userId } });
    case 422:
      return routeErrorResponse(422, errorMessage(failure.code), route, { cause: error, code: failure.code, metadata: { user_id: userId } });
    case 429:
      return routeErrorResponse(429, errorMessage(failure.code), route, { cause: error, code: failure.code, metadata: { user_id: userId } });
    case 502:
      return routeErrorResponse(502, errorMessage(failure.code), route, { cause: error, code: failure.code, metadata: { user_id: userId } });
    case 503:
      return routeErrorResponse(503, errorMessage(failure.code), route, { cause: error, code: failure.code, metadata: { user_id: userId } });
    default:
      return routeErrorResponse(500, errorMessage(failure.code), route, { cause: error, code: failure.code, metadata: { user_id: userId } });
  }
}
