import 'server-only';

import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { personaNotFound, personaValidationError } from '@/lib/persona-route-auth';
import { PERSONA_SKILLS_MAX_PER_PERSONA } from '@/lib/contracts/persona-skills';
import { PersonaSkillStoreError } from '@/lib/persona-skills-store';

export function skillStoreFailure(route: string, error: unknown): NextResponse {
  if (!(error instanceof PersonaSkillStoreError)) {
    logger.error('[persona-skills] request failed', error, { route });
    return apiErrorResponse(500, 'Failed to load or save the persona skills.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  if (error.code === 'not_found') {
    if (error.message.startsWith('skill ')) {
      return apiErrorResponse(404, errorMessage(ERROR_CODES.PERSONA_SKILL_NOT_FOUND), {
        route,
        code: ERROR_CODES.PERSONA_SKILL_NOT_FOUND,
        field: 'slug',
      });
    }
    return personaNotFound(route);
  }
  if (error.code === 'slug_taken') {
    return apiErrorResponse(409, errorMessage(ERROR_CODES.PERSONA_SKILL_SLUG_TAKEN), {
      route,
      code: ERROR_CODES.PERSONA_SKILL_SLUG_TAKEN,
      field: 'slug',
    });
  }
  if (error.code === 'limit') {
    return apiErrorResponse(
      409,
      formatSkillLimitMessage(),
      { route, code: ERROR_CODES.PERSONA_SKILL_LIMIT_REACHED, field: 'slug' },
    );
  }
  if (error.code === 'conflict') {
    return apiErrorResponse(409, errorMessage(ERROR_CODES.PERSONA_SKILL_VERSION_CONFLICT), {
      route,
      code: ERROR_CODES.PERSONA_SKILL_VERSION_CONFLICT,
    });
  }
  if (error.code === 'invalid') return personaValidationError(route, error.message, 'markdown');
  logger.error('[persona-skills] storage failed', error, { route });
  return apiErrorResponse(500, 'Failed to load or save the persona skills.', { route, code: ERROR_CODES.INTERNAL_ERROR });
}

function formatSkillLimitMessage(): string {
  const template = errorMessage(ERROR_CODES.PERSONA_SKILL_LIMIT_REACHED);
  return template.replace('{limit}', String(PERSONA_SKILLS_MAX_PER_PERSONA));
}
