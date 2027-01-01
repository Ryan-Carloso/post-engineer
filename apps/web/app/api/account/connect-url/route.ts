import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { oauthRedirectEnvName, resolveOAuthRedirectUri } from '@/lib/oauth-utils';
import { missingOAuthEnvVars } from '@/lib/oauth-provider-configured';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import {
  buildOAuthConnectUrl,
  isOAuthConnectProvider,
  storeOAuthState,
  oauthStateRef,
  type OAuthConnectProvider,
} from '@/lib/oauth-connect';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import {
  DIRECT_CONNECT_PROVIDERS,
  PROVIDER_CONNECT_REQUIREMENT,
  serverOAuthEnvPrefix,
  type DirectConnectProvider,
} from '@/lib/contracts/providers';
import { z } from 'zod';
import { readRequestJson } from '@/lib/request-body';

const connectUrlBodySchema = z.object({ provider: z.string() });

export const CONNECT_URL_ERRORS = {
  AUTHENTICATION_REQUIRED: 'authentication_required',
  INVALID_JSON_BODY: 'invalid_json_body',
  BLUESKY_REQUIRES_APP_PASSWORD: 'bluesky_requires_app_password',
  TELEGRAM_REQUIRES_BOT_TOKEN: 'telegram_requires_bot_token',
  GHOST_REQUIRES_ADMIN_API_KEY: 'ghost_requires_admin_api_key',
  WORDPRESS_REQUIRES_APPLICATION_PASSWORD: 'wordpress_requires_application_password',
  DEVTO_REQUIRES_API_KEY: 'devto_requires_api_key',
  HASHNODE_REQUIRES_PERSONAL_ACCESS_TOKEN: 'hashnode_requires_personal_access_token',
  INVALID_PROVIDER: 'invalid_provider',
  PROVIDER_NOT_CONFIGURED: ERROR_CODES.PROVIDER_NOT_CONFIGURED,
  STATE_STORE_FAILED: 'state_store_failed',
  INTERNAL_ERROR: 'internal_error',
} as const;

export type ConnectUrlErrorCode =
  (typeof CONNECT_URL_ERRORS)[keyof typeof CONNECT_URL_ERRORS];

const DIRECT_CONNECT_ERRORS: Record<DirectConnectProvider, ConnectUrlErrorCode> = {
  bluesky: CONNECT_URL_ERRORS.BLUESKY_REQUIRES_APP_PASSWORD,
  '3speak': CONNECT_URL_ERRORS.INVALID_PROVIDER,
  telegram: CONNECT_URL_ERRORS.TELEGRAM_REQUIRES_BOT_TOKEN,
  ghost: CONNECT_URL_ERRORS.GHOST_REQUIRES_ADMIN_API_KEY,
  wordpress: CONNECT_URL_ERRORS.WORDPRESS_REQUIRES_APPLICATION_PASSWORD,
  devto: CONNECT_URL_ERRORS.DEVTO_REQUIRES_API_KEY,
  hashnode: CONNECT_URL_ERRORS.HASHNODE_REQUIRES_PERSONAL_ACCESS_TOKEN,
};

function isDirectConnectProvider(value: unknown): value is DirectConnectProvider {
  return typeof value === 'string' && (DIRECT_CONNECT_PROVIDERS as readonly string[]).includes(value);
}

function errorResponse(
  status: number,
  error: ConnectUrlErrorCode,
  route: string,
  cause?: unknown,
  options?: { metadata?: Record<string, unknown>; extra?: Record<string, unknown> },
): NextResponse {
  return apiErrorResponse(status, error, { route, cause, metadata: options?.metadata, extra: options?.extra });
}

function notConfiguredResponse(provider: OAuthConnectProvider, userId: string, missingEnvVars: string[]): NextResponse {
  const displayName = PROVIDER_CONNECT_REQUIREMENT[provider].displayName;
  return apiErrorResponse(409, `${displayName} is not configured on this server yet.`, {
    route: 'POST /api/account/connect-url',
    code: ERROR_CODES.PROVIDER_NOT_CONFIGURED,
    metadata: { provider, user_id: userId, missing_env_vars: missingEnvVars },
    extra: { provider },
  });
}

function resolveConfiguredRedirectUri(
  request: NextRequest,
  provider: OAuthConnectProvider,
  userId: string,
): { redirectUri: string } | { response: NextResponse } {
  const missing = missingOAuthEnvVars(provider);
  if (missing.length > 0) {
    return { response: notConfiguredResponse(provider, userId, missing) };
  }
  const prefix = serverOAuthEnvPrefix(provider);
  const localEnv = `${prefix}_REDIRECT_URI_LOCAL`;
  const prodEnv = `${prefix}_REDIRECT_URI`;
  try {
    return { redirectUri: resolveOAuthRedirectUri(request, localEnv, prodEnv) };
  } catch {
    return { response: notConfiguredResponse(provider, userId, [oauthRedirectEnvName(request, localEnv, prodEnv)]) };
  }
}

async function buildAndStoreConnectUrl(
  provider: OAuthConnectProvider,
  redirectUri: string,
  userId: string,
  isApiKey: boolean,
  logId: string,
): Promise<NextResponse> {
  const built = await buildOAuthConnectUrl(provider, redirectUri);
  if (!built.ok) {
    if (built.code === CONNECT_URL_ERRORS.PROVIDER_NOT_CONFIGURED) {
      return notConfiguredResponse(provider, userId, missingOAuthEnvVars(provider));
    }
    return errorResponse(
      500,
      CONNECT_URL_ERRORS.INTERNAL_ERROR,
      'POST /api/account/connect-url',
      new Error(`OAuth connect URL build failed: ${built.error}`),
      { metadata: { provider, user_id: userId } },
    );
  }

  const supabase = createSupabaseServiceClient();
  try {
    await storeOAuthState(supabase, {
      state: built.state,
      userId,
      provider,
      nonce: built.nonce,
      redirectUri,
      ...(built.codeVerifier !== undefined ? { codeVerifier: built.codeVerifier } : {}),
    });
  } catch (storeError) {
    return errorResponse(
      500,
      CONNECT_URL_ERRORS.STATE_STORE_FAILED,
      'POST /api/account/connect-url',
      storeError instanceof Error ? storeError : new Error('Failed to store OAuth state.'),
    );
  }

  logger.info('[oauth-connect] connect URL issued', {
    logId,
    provider,
    user_id: userId,
    stateRef: oauthStateRef(built.state),
    viaApiKey: isApiKey,
    redirectUri,
  });

  return NextResponse.json({ success: true, auth_url: built.authUrl });
}

async function postHandler(request: NextRequest): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.connectUrl);
  if (limited) return limited;

  const logId = logger.generateLogId();
  try {
    const { auth, error: authError } = await requireSupabaseSession(request, { confirmSession: true });
    if (authError?.status === 503) return authError;
    if (authError || !auth) {
      return errorResponse(401, CONNECT_URL_ERRORS.AUTHENTICATION_REQUIRED, 'POST /api/account/connect-url');
    }

    const read = await readRequestJson(request, 'POST /api/account/connect-url', {
      malformed: () => errorResponse(400, CONNECT_URL_ERRORS.INVALID_JSON_BODY, 'POST /api/account/connect-url'),
    });
    if (!read.ok) return read.response;
    const parsedBody = connectUrlBodySchema.safeParse(read.value);
    const provider: unknown = parsedBody.success ? parsedBody.data.provider : undefined;

    if (isDirectConnectProvider(provider)) {
      return errorResponse(400, DIRECT_CONNECT_ERRORS[provider], 'POST /api/account/connect-url');
    }
    if (!isOAuthConnectProvider(provider)) {
      return errorResponse(400, CONNECT_URL_ERRORS.INVALID_PROVIDER, 'POST /api/account/connect-url');
    }

    const resolved = resolveConfiguredRedirectUri(request, provider, auth.userId);
    if ('response' in resolved) return resolved.response;
    const redirectUri = resolved.redirectUri;

    return await buildAndStoreConnectUrl(provider, redirectUri, auth.userId, auth.isApiKey === true, logId);
  } catch (error) {
    const cause = error instanceof Error ? error : new Error('Unknown error.');
    return errorResponse(500, CONNECT_URL_ERRORS.INTERNAL_ERROR, 'POST /api/account/connect-url', cause);
  }
}

export const POST = withApiErrorReporting('POST /api/account/connect-url', postHandler, { getUserId: resolveReportingUserId });
