import type { NextResponse } from 'next/server';
import { PERSONA_NAME_MAX_LENGTH_MESSAGE } from '@/lib/contracts/persona-limits';
import { personaValidationError } from './validation-error';

const CHECK_VIOLATION = '23514';

const OBJECT_CHECK = /^personas_([a-z_]+)_object_check$/;

const CONSTRAINT_MESSAGES: Record<string, string> = {
  personas_visual_identity_check: 'A persona cannot have both a photo and an avatar. Upload a new photo to replace the avatar.',
  personas_name_length_check: PERSONA_NAME_MAX_LENGTH_MESSAGE,
};

const GENERIC_CHECK_MESSAGE = 'A persona value is not allowed.';

interface WriteError {
  code?: string | null;
  message?: string | null;
}

function constraintName(message: string | null | undefined): string | null {
  if (typeof message !== 'string') return null;
  const match = /check constraint\s+["']([a-z0-9_]+)["']/i.exec(message);
  return match?.[1] ?? null;
}

function constraintMessage(name: string): string | undefined {
  const column = OBJECT_CHECK.exec(name)?.[1];
  if (column === undefined) return CONSTRAINT_MESSAGES[name];
  const field = column.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());
  return `${field}: must be an object`;
}

export function personaCheckViolationResponse(
  error: WriteError | null | undefined,
  route: string,
): NextResponse | null {
  if (error?.code !== CHECK_VIOLATION) return null;
  const name = constraintName(error.message);
  const mapped = name === null ? undefined : constraintMessage(name);
  const cause = name === null ? { code: CHECK_VIOLATION } : { code: CHECK_VIOLATION, constraint: name };
  return personaValidationError(mapped ?? GENERIC_CHECK_MESSAGE, route, { cause, field: 'body' });
}
