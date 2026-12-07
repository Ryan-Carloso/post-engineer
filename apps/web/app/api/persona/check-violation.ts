import type { NextResponse } from 'next/server';
import { personaValidationError } from './validation-error';

const CHECK_VIOLATION = '23514';

const CONSTRAINT_MESSAGES: Record<string, string> = {
  personas_identity_card_object_check: 'identityCard: must be an object',
  personas_bible_object_check: 'bible: must be an object',
  personas_visual_identity_check: 'A persona cannot have both a photo and an avatar. Upload a new photo to replace the avatar.',
};

const GENERIC_CHECK_MESSAGE = 'A persona value is not allowed.';

interface WriteError {
  code?: string | null;
  message?: string | null;
}

function constraintName(message: string | null | undefined): string | null {
  if (typeof message !== 'string') return null;
  const match = /check constraint "([a-z0-9_]+)"/.exec(message);
  return match?.[1] ?? null;
}

export function personaCheckViolationResponse(
  error: WriteError | null | undefined,
  route: string,
): NextResponse | null {
  if (error?.code !== CHECK_VIOLATION) return null;
  const name = constraintName(error.message);
  const mapped = name === null ? undefined : CONSTRAINT_MESSAGES[name];
  const cause = name === null ? { code: CHECK_VIOLATION } : { code: CHECK_VIOLATION, constraint: name };
  return personaValidationError(mapped ?? GENERIC_CHECK_MESSAGE, route, { cause });
}
