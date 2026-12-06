import 'server-only';

import type { NextResponse } from 'next/server';
import { readBoundedText } from '@/lib/oauth/dcr-limits';
import { personaValidationError } from '@/lib/persona-route-auth';

const MEMORY_BODY_MAX_BYTES = 8192;

export async function readJsonObject(request: Request, route: string): Promise<Record<string, unknown> | NextResponse> {
  const text = await readBoundedText(request, MEMORY_BODY_MAX_BYTES);
  if (!text.ok) return personaValidationError(route, `body: at most ${MEMORY_BODY_MAX_BYTES} bytes`, 'body');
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
