import 'server-only';

import { NextResponse, type NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { apiErrorResponse } from '@/lib/api-error';
import { oauthRedirectEnvName, resolveOAuthRedirectUri } from '@/lib/oauth-utils';
import { sessionUserId } from '@/lib/oauth/session-user';
import { applyRateLimit, type RateLimitProfile } from '@/lib/rate-limit';
import { markApiErrorReported } from '@/lib/api-error-reporting';
import { ERROR_CODES } from '@/lib/error-codes';
import { missingOAuthEnvVars } from '@/lib/oauth-provider-configured';
import {
  PROVIDER_CONNECT_REQUIREMENT,
  serverOAuthEnvPrefix,
  type OAuthConnectProvider,
} from '@/lib/contracts/providers';

export interface SocialOAuthApp {
  provider: OAuthConnectProvider;
}

function notConfiguredResponse(
  request: NextRequest,
  provider: OAuthConnectProvider,
  userId: string,
  missingEnvVars: string[],
): NextResponse {
  const displayName = PROVIDER_CONNECT_REQUIREMENT[provider].displayName;
  const message = `${displayName} is not configured on this server yet.`;
  const route = `GET ${request.nextUrl.pathname}`;
  return apiErrorResponse(409, message, {
    route,
    code: ERROR_CODES.PROVIDER_NOT_CONFIGURED,
    extra: { provider },
    metadata: { provider, user_id: userId, missing_env_vars: missingEnvVars },
  });
}

export function authorizationUrlResponse(authUrl: string): NextResponse {
  return NextResponse.json({
    success: true,
    message: 'Authorization URL generated',
    auth_url: authUrl,
  });
}

export async function startSocialOAuth(
  request: NextRequest,
  profile: RateLimitProfile,
  app: SocialOAuthApp,
  authorize: (redirectUri: string, userId: string) => Promise<NextResponse>,
): Promise<NextResponse> {
  const limited = await applyRateLimit(request, profile);
  if (limited) return limited;

  const logId = logger.generateLogId();

  try {
    const userId = await sessionUserId();
    if (userId === null) {
      return NextResponse.json(
        { success: false, error: 'Authentication required. Please log in.' },
        { status: 401 }
      );
    }

    const missing = missingOAuthEnvVars(app.provider);
    if (missing.length > 0) {
      return notConfiguredResponse(request, app.provider, userId, missing);
    }

    const prefix = serverOAuthEnvPrefix(app.provider);
    const localEnvName = `${prefix}_REDIRECT_URI_LOCAL`;
    const productionEnvName = `${prefix}_REDIRECT_URI`;
    let redirectUri: string;
    try {
      redirectUri = resolveOAuthRedirectUri(request, localEnvName, productionEnvName);
    } catch {
      const missingRedirect = oauthRedirectEnvName(request, localEnvName, productionEnvName);
      return notConfiguredResponse(request, app.provider, userId, [missingRedirect]);
    }
    return await authorize(redirectUri, userId);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error generating authorization URL';
    logger.logOAuthError(logId, new Error(errorMessage));
    const response = NextResponse.json(
      { success: false, error: 'Failed to generate the authorization URL.' },
      { status: 500 }
    );
    markApiErrorReported(response);
    return response;
  }
}
