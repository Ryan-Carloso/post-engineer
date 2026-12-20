import 'server-only';

import type { NextResponse } from 'next/server';
import type { z } from 'zod';
import { apiErrorResponse } from '@/lib/api-error';
import { firstIssue } from '@/lib/contracts/persona-memory';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { personaValidationError } from '@/lib/persona-route-auth';

export function testInvalid(route: string, error: z.ZodError, root: string): NextResponse {
  const issue = error.issues[0];
  const field = [root, ...(issue === undefined ? [] : issue.path.map(String))].filter((part) => part.length > 0).join('.');
  return personaValidationError(route, firstIssue(error, root), field);
}

export function testFailed(route: string, message: string, cause: unknown): NextResponse {
  return apiErrorResponse(500, message, { route, code: ERROR_CODES.INTERNAL_ERROR, cause });
}

export function accountNotBound(route: string): NextResponse {
  return personaValidationError(
    route,
    'accountId is not a YouTube publishing account of this persona: bind it with accounts_write (action: set_persona_publishing) first.',
    'accountId',
  );
}

export function testNotFound(route: string): NextResponse {
  return apiErrorResponse(404, errorMessage(ERROR_CODES.EXPERIMENT_NOT_FOUND), { route, code: ERROR_CODES.EXPERIMENT_NOT_FOUND, field: 'id' });
}
