import 'server-only';

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { accessWindowActive } from '@/lib/access';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { LiveService, type LiveCaller, type LiveOutcome } from '@/lib/live-service';
import { createLiveStore } from '@/lib/live-store';
import { liveAccessToken } from '@/lib/live-tokens';
import { readBoundedText } from '@/lib/oauth/dcr-limits';
import type { PersonaRouteAuth } from '@/lib/persona-route-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { callYouTubeForUser } from '@/lib/youtube-user-limits';

const LIVE_BODY_MAX_BYTES = 16_384;

export function liveService(): LiveService {
  return new LiveService({
    store: createLiveStore(createSupabaseServiceClient()),
    accessToken: liveAccessToken,
    accessActive: accessWindowActive,
    callYouTube: callYouTubeForUser,
  });
}

export function liveCaller(auth: PersonaRouteAuth): LiveCaller {
  return { userId: auth.userId };
}

export function liveOutcomeResponse<T>(route: string, outcome: LiveOutcome<T>, status = 200): NextResponse {
  if (outcome.ok) return NextResponse.json(outcome.value, { status });
  const code = ERROR_CODES[outcome.code];
  switch (outcome.status) {
    case 401:
      return apiErrorResponse(401, outcome.message, { route, code });
    case 402:
      return apiErrorResponse(402, outcome.message, { route, code });
    case 403:
      return apiErrorResponse(403, outcome.message, { route, code });
    case 404:
      return apiErrorResponse(404, outcome.message, { route, code });
    case 409:
      return apiErrorResponse(409, outcome.message, { route, code });
    default:
      return apiErrorResponse(500, outcome.message, { route, code });
  }
}

export async function readLiveBody<T>(
  request: Request,
  route: string,
  schema: z.ZodType<T>,
): Promise<T | NextResponse> {
  const text = await readBoundedText(request, LIVE_BODY_MAX_BYTES);
  if (!text.ok) {
    return apiErrorResponse(400, `body: at most ${LIVE_BODY_MAX_BYTES} bytes`, {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'body',
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text.text);
  } catch {
    return apiErrorResponse(400, 'Request body must be valid JSON.', {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'body',
    });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue === undefined ? 'body' : issue.path.join('.') || 'body';
    const message = issue === undefined ? 'Request validation failed.' : `${field}: ${issue.message}`;
    return apiErrorResponse(400, message, { route, code: ERROR_CODES.VALIDATION_FAILED, field });
  }
  return parsed.data;
}

export function liveSessionId(raw: string, route: string): string | NextResponse {
  const parsed = z.string().uuid().safeParse(raw);
  if (!parsed.success) {
    return apiErrorResponse(404, 'Live session not found.', {
      route,
      code: ERROR_CODES.LIVE_SESSION_NOT_FOUND,
    });
  }
  return parsed.data;
}
