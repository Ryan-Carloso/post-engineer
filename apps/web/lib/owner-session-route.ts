import 'server-only';

import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, type RateLimitProfile } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';

export interface OwnerSession {
  userId: string;
}

export async function ownerSession(request: Request, route: string, profile: RateLimitProfile, action: string): Promise<OwnerSession | NextResponse> {
  const { auth, error } = await requireSupabaseSession(request);
  if (error) return error;
  const limited = await applyRateLimit(request, profile, auth.userId);
  if (limited) return limited;
  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, `Only the owner can ${action}, in the app, not through an API key or an OAuth app.`, {
      route,
      code: ERROR_CODES.BROWSER_SESSION_REQUIRED,
    });
  }
  return { userId: auth.userId };
}
