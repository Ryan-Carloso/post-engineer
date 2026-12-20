import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';

import { MastodonStartConnectBodySchema } from '@/lib/contracts/accounts';
import { reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage, formatErrorMessage, type ErrorCode } from '@/lib/error-codes';
import {
  MastodonError,
  buildMastodonAuthorizeUrl,
  inspectMastodonInstance,
  normalizeMastodonHost,
  registerMastodonApp,
} from '@/lib/mastodon';
import { storeOAuthState } from '@/lib/oauth-connect';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const ROUTE = 'POST /api/mastodon-connect/start';

function mastodonRedirectUri(request: NextRequest): string {
  const local = process.env.MASTODON_REDIRECT_URI_LOCAL;
  const production = process.env.MASTODON_REDIRECT_URI;
  const url = new URL(request.url);
  if (process.env.NODE_ENV !== 'production' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1') && local) {
    return local;
  }
  if (production) return production;
  if (local) return local;
  return `${url.origin}/api/mastodon-connect/callback`;
}

function connectErrorCode(error: MastodonError): { code: ErrorCode; status: number; report: boolean } {
  switch (error.code) {
    case 'invalid_host':
    case 'private_host':
    case 'unresolved_host':
    case 'redirect_blocked':
      return { code: ERROR_CODES.MASTODON_HOST_BLOCKED, status: 400, report: false };
    case 'registration_disabled':
      return { code: ERROR_CODES.MASTODON_REGISTRATION_DISABLED, status: 400, report: true };
    case 'rate_limited':
      return { code: ERROR_CODES.MASTODON_RATE_LIMITED, status: 429, report: true };
    case 'not_mastodon':
    case 'endpoint_unavailable':
    case 'invalid_response':
      return { code: ERROR_CODES.MASTODON_INSTANCE_REJECTED, status: 400, report: true };
    case 'transient':
    case 'media_processing_timeout':
    case 'publish_unknown':
    case 'oauth_failed':
    case 'unauthorized':
    case 'content_rejected':
    case 'media_not_allowed':
    case 'text_too_long':
      return { code: ERROR_CODES.MASTODON_UNREACHABLE, status: 502, report: true };
  }
}

async function readInstance(request: Request): Promise<{ ok: true; instance: string } | { ok: false; response: NextResponse }> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return {
      ok: false,
      response: routeErrorResponse(400, 'Request body must be valid JSON.', ROUTE, { code: ERROR_CODES.VALIDATION_FAILED }),
    };
  }
  const parsed = MastodonStartConnectBodySchema.safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') ?? 'instance';
    return {
      ok: false,
      response: routeErrorResponse(400, parsed.error.issues[0]?.message ?? 'Invalid request body.', ROUTE, {
        code: ERROR_CODES.VALIDATION_FAILED,
        field,
      }),
    };
  }
  return { ok: true, instance: parsed.data.instance };
}

async function postHandler(request: NextRequest): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.mastodonConnect);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) {
    return routeErrorResponse(401, 'Authentication required. Please log in.', ROUTE);
  }
  const userId = auth.userId;

  const body = await readInstance(request);
  if (!body.ok) return body.response;

  const logId = Math.random().toString(36).slice(2, 10);
  let host: string;
  try {
    host = normalizeMastodonHost(body.instance);
  } catch (error) {
    if (error instanceof MastodonError) {
      const mapped = connectErrorCode(error);
      return routeErrorResponse(mapped.status, errorMessage(mapped.code), ROUTE, {
        cause: error,
        code: mapped.code,
        metadata: { userId, instance: body.instance.slice(0, 120), logId },
      });
    }
    throw error;
  }

  try {
    await inspectMastodonInstance(host);
    const redirectUri = mastodonRedirectUri(request);
    const app = await registerMastodonApp(host, redirectUri);
    const state = randomBytes(32).toString('base64url');
    const nonce = randomBytes(16).toString('hex');
    await storeOAuthState(createSupabaseServiceClient(), {
      state,
      userId,
      provider: 'mastodon',
      nonce,
      redirectUri,
      encryptedContext: {
        instance: app.instance,
        client_id: app.clientId,
        client_secret: app.clientSecret,
      },
    });
    const authUrl = buildMastodonAuthorizeUrl(app.instance, app.clientId, redirectUri, state);
    return NextResponse.json({ success: true, auth_url: authUrl });
  } catch (error) {
    if (error instanceof MastodonError) {
      const mapped = connectErrorCode(error);
      if (mapped.report) {
        await reportProfileFetchFailed('mastodon', 'connect', error, userId);
      }
      return routeErrorResponse(mapped.status, errorMessage(mapped.code), ROUTE, {
        cause: error,
        code: mapped.code,
        metadata: { userId, instance: host, logId },
      });
    }
    await reportProfileFetchFailed('mastodon', 'connect', error, userId);
    return routeErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), ROUTE, {
      cause: error,
      code: ERROR_CODES.INTERNAL_ERROR,
      metadata: { userId, instance: host, logId },
    });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
