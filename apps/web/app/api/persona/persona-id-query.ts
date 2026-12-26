import type { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { parsePersonaIdQuery } from '@/lib/contracts/personas';

export function personaIdQuery(
  request: Request,
  route: string,
): { personaId: string } | { error: NextResponse } {
  const parsed = parsePersonaIdQuery(request.url);
  if (!parsed.ok) {
    return {
      error: apiErrorResponse(400, parsed.error, { route, code: ERROR_CODES.VALIDATION_FAILED, field: 'personaId' }),
    };
  }
  return { personaId: parsed.query.personaId };
}
