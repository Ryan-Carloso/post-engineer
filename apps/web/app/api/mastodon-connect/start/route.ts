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
import { mastodonRedirectUri } from '@/lib/oauth/mastodon-callback-server';
import { storeOAuthState } from '@/lib/oauth-connect';
import { oauthRedirectEnvName, resolveOAuthRedirectUri } from '@/lib/oauth-utils';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { readRequestJson } from '@/lib/request-body';

const ROUTE = 'POST /api/mastodon-connect/start';

function connectErrorCode(error: MastodonError): { code: ErrorCode; status: number; report: boolean } {
  switch (error.code) {
    case 'invalid_host':
    case 'private_host':
    case 'unresolved_host':
    case 'redirect_blocked':
      return { code: ERROR_CODES.MASTODON_HOST_BLOCKED, status: 400, report: false };
    case 'registration_disabled':
      return { code: ERROR_CODES.MASTODON_REGISTRATION_DISABLED, status: 400, report: false };
    case 'rate_limited':
      return { code: ERROR_CODES.MASTODON_RATE_LIMITED, status: 429, report: true };
    case 'not_mastodon':
    case 'endpoint_unavailable':
    case 'invalid_response':
      return { code: ERROR_CODES.MASTODON_INSTANCE_REJECTED, status: 400, report: false };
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

function connectFailureResponse(
  mapped: { code: ErrorCode; status: number },
  error: unknown,
  message: string,
  metadata: { user_id: string; instance: string; logId: string },
): NextResponse {
  if (mapped.status === 400) {
    return routeErrorResponse(400, message, ROUTE, {
      cause: error,
      code: mapped.code,
      metadata,
      field: 'instance',
    });
  }
  if (mapped.status === 429) {
    return routeErrorResponse(429, message, ROUTE, {
      cause: error,
      code: mapped.code,
      metadata,
    });
  }
  return routeErrorResponse(502, message, ROUTE, {
    cause: error,
    code: mapped.code,
    metadata,
  });
}

async function readInstance(request: Request): Promise<{ ok: true; instance: string } | { ok: false; response: NextResponse }> {
  const read = await readRequestJson(request, ROUTE, {
    malformed: () =>
      routeErrorResponse(400, 'Request body must be valid JSON.', ROUTE, {
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'instance',
      }),
  });
  if (!read.ok) return read;
  const parsed = MastodonStartConnectBodySchema.safeParse(read.value);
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

  const { auth, error: authError } = await requireSupabaseSession(request, { confirmSession: true });
  if (authError?.status === 503) return authError;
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
      return connectFailureResponse(mapped, error, errorMessage(mapped.code), {
        user_id: userId,
        instance: '<invalid>',
        logId,
      });
    }
    throw error;
  }

  let redirectUri: string;
  try {
    redirectUri = mastodonRedirectUri(
      resolveOAuthRedirectUri(request, 'MASTODON_REDIRECT_URI_LOCAL', 'MASTODON_REDIRECT_URI'),
      host,
    );
  } catch {
    const missingEnvVars = [oauthRedirectEnvName(request, 'MASTODON_REDIRECT_URI_LOCAL', 'MASTODON_REDIRECT_URI')];
    return routeErrorResponse(409, formatErrorMessage(ERROR_CODES.PROVIDER_NOT_CONFIGURED, { provider: 'Mastodon' }), ROUTE, {
      code: ERROR_CODES.PROVIDER_NOT_CONFIGURED,
      metadata: { provider: 'mastodon', user_id: userId, instance: host, logId, missing_env_vars: missingEnvVars },
      extra: { provider: 'mastodon' },
    });
  }

  try {
    await inspectMastodonInstance(host);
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
        startedVia: auth.isApiKey === true || auth.isOAuth === true ? 'link' : 'web',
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
      return connectFailureResponse(mapped, error, errorMessage(mapped.code), {
        user_id: userId,
        instance: host,
        logId,
      });
    }
    await reportProfileFetchFailed('mastodon', 'connect', error, userId);
    return routeErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), ROUTE, {
      cause: error,
      code: ERROR_CODES.INTERNAL_ERROR,
      metadata: { user_id: userId, instance: host, logId },
    });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
