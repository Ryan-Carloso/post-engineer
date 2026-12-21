import 'server-only';

import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { personaNotFound, personaValidationError } from '@/lib/persona-route-auth';
import { PersonalityStoreError } from '@/lib/persona-personality-store';

export function personalityStoreFailure(route: string, error: unknown): NextResponse {
  if (!(error instanceof PersonalityStoreError)) {
    logger.error('[persona-personality] request failed', error, { route });
    return apiErrorResponse(500, 'Failed to load or save the persona personality.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  if (error.code === 'not_found') return personaNotFound(route);
  if (error.code === 'version_not_found') {
    return apiErrorResponse(404, errorMessage(ERROR_CODES.PERSONA_PERSONALITY_VERSION_NOT_FOUND), {
      route,
      code: ERROR_CODES.PERSONA_PERSONALITY_VERSION_NOT_FOUND,
      field: 'version',
    });
  }
  if (error.code === 'conflict') {
    return apiErrorResponse(409, errorMessage(ERROR_CODES.PERSONALITY_VERSION_CONFLICT), {
      route,
      code: ERROR_CODES.PERSONALITY_VERSION_CONFLICT,
      extra: { currentVersion: error.currentVersion },
    });
  }
  if (error.code === 'invalid') return personaValidationError(route, error.message, 'markdown');
  logger.error('[persona-personality] storage failed', error, { route });
  return apiErrorResponse(500, 'Failed to load or save the persona personality.', { route, code: ERROR_CODES.INTERNAL_ERROR });
}
