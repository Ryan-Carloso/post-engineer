import 'server-only';

import type { NextResponse } from 'next/server';
import { readBoundedText } from '@/lib/oauth/dcr-limits';
import { personaValidationError } from '@/lib/persona-route-auth';

const PERSONA_BODY_MAX_BYTES = 8192;

export async function readJsonObject(
  request: Request,
  route: string,
  maxBytes: number = PERSONA_BODY_MAX_BYTES,
): Promise<Record<string, unknown> | NextResponse> {
  const text = await readBoundedText(request, maxBytes);
  if (!text.ok) return personaValidationError(route, `body: at most ${maxBytes} bytes`, 'body');
  let body: unknown;
  try {
    body = JSON.parse(text.text);
  } catch {
    return personaValidationError(route, 'Request body must be valid JSON.', 'body');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return personaValidationError(route, 'Request body must be a JSON object.', 'body');
  }
  return body as Record<string, unknown>;
}
