import { NextResponse } from 'next/server';

import { reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { routeErrorResponse } from '@/lib/api-error';
import { parseConnectFields } from '@/lib/connect-fields';
import { WordpressConnectBodySchema } from '@/lib/contracts/accounts';
import { ERROR_CODES, errorMessage, type ErrorCode } from '@/lib/error-codes';
import { WordpressError } from '@/lib/errors';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { encryptTokens } from '@/lib/token-crypto';
import { testWordpressConnection } from '@/lib/wordpress';

const ROUTE = 'POST /api/wordpress-connect';

interface ConnectFailure {
  status: number;
  code: ErrorCode;
  field: string;
}

function connectFailure(error: WordpressError): ConnectFailure {
  switch (error.code) {
    case 'invalid_url':
      return { status: 400, code: ERROR_CODES.WORDPRESS_INVALID_URL, field: 'siteUrl' };
    case 'insecure_url':
      return { status: 400, code: ERROR_CODES.WORDPRESS_REQUIRES_HTTPS, field: 'siteUrl' };
    case 'unsafe_host':
      return { status: 400, code: ERROR_CODES.WORDPRESS_UNSAFE_HOST, field: 'siteUrl' };
    case 'cross_origin_redirect':
      return { status: 400, code: ERROR_CODES.WORDPRESS_CROSS_ORIGIN_REDIRECT, field: 'siteUrl' };
    case 'invalid_rest_link':
      return { status: 400, code: ERROR_CODES.WORDPRESS_INVALID_REST_LINK, field: 'siteUrl' };
    case 'port_blocked':
      return { status: 400, code: ERROR_CODES.WORDPRESS_PORT_BLOCKED, field: 'siteUrl' };
    case 'invalid_credential':
      return { status: 422, code: ERROR_CODES.WORDPRESS_CREDENTIAL_REJECTED, field: 'applicationPassword' };
    case 'permission_denied':
      return { status: 403, code: ERROR_CODES.WORDPRESS_PERMISSION_DENIED, field: 'username' };
    case 'rest_disabled':
      return { status: 404, code: ERROR_CODES.WORDPRESS_REST_DISABLED, field: 'siteUrl' };
    default:
      return { status: 502, code: ERROR_CODES.WORDPRESS_SITE_UNREACHABLE, field: 'siteUrl' };
  }
}

async function readCredentials(
  request: Request,
): Promise<
  | { ok: true; siteUrl: string; username: string; applicationPassword: string }
  | { ok: false; error: string; field: string }
> {
  const read = await parseConnectFields(request, ['siteUrl', 'username', 'applicationPassword']);
  if (!read.ok) return { ok: false, error: read.error, field: read.field };
  const parsed = WordpressConnectBodySchema.safeParse(read.fields);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: issue?.message ?? 'Invalid WordPress connection details.',
      field: issue?.path.join('.') || 'body',
    };
  }
  const applicationPassword = parsed.data.applicationPassword.replace(/\s+/g, '');
  if (applicationPassword === '') {
    return {
      ok: false,
      error: 'WordPress application password is required.',
      field: 'applicationPassword',
    };
  }
  return {
    ok: true,
    siteUrl: parsed.data.siteUrl.trim(),
    username: parsed.data.username.trim(),
    applicationPassword,
  };
}

function wordpressConnectErrorResponse(error: WordpressError, userId: string): NextResponse {
  const failure = connectFailure(error);
  const base = { cause: error, code: failure.code, metadata: { user_id: userId } };
  switch (failure.status) {
    case 400:
      return routeErrorResponse(400, errorMessage(failure.code), ROUTE, { ...base, field: failure.field });
    case 403:
      return routeErrorResponse(403, errorMessage(failure.code), ROUTE, { ...base, field: failure.field });
    case 404:
      return routeErrorResponse(404, errorMessage(failure.code), ROUTE, { ...base, field: failure.field });
    case 422:
      return routeErrorResponse(422, errorMessage(failure.code), ROUTE, { ...base, field: failure.field });
    default:
      return routeErrorResponse(502, errorMessage(failure.code), ROUTE, { ...base, field: failure.field });
  }
}

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.wordpressConnect);
  if (limited) return limited;

  const { auth, error: authError } = await requireWebSession(request, { confirmSession: true });
  if (authError || !auth) {
    return authError ?? routeErrorResponse(401, 'Authentication required.', ROUTE);
  }

  const credentials = await readCredentials(request);
  if (!credentials.ok) {
    return routeErrorResponse(400, credentials.error, ROUTE, { field: credentials.field });
  }

  let info;
  try {
    info = await testWordpressConnection({
      siteUrl: credentials.siteUrl,
      username: credentials.username,
      applicationPassword: credentials.applicationPassword,
    });
  } catch (error) {
    await reportProfileFetchFailed('wordpress', 'connect', error, auth.userId);
    if (error instanceof WordpressError) {
      return wordpressConnectErrorResponse(error, auth.userId);
    }
    return routeErrorResponse(500, errorMessage(ERROR_CODES.WORDPRESS_CONNECT_FAILED), ROUTE, {
      cause: error,
      code: ERROR_CODES.WORDPRESS_CONNECT_FAILED,
      metadata: { user_id: auth.userId },
      logMessage: 'WordPress connection failed.',
    });
  }

  const supabase = createSupabaseServiceClient();
  try {
    const encrypted = encryptTokens(
      {
        access_token: credentials.applicationPassword,
        token_type: 'wordpress_application_password',
        username: info.username,
      },
      {
        purpose: 'social-account-tokens',
        userId: auth.userId,
        provider: 'wordpress',
        accountId: info.providerAccountId,
      },
    );
    const accountName = info.siteName ?? new URL(info.siteUrl).hostname;
    const { data: upserted, error: upsertError } = await supabase
      .from('social_accounts')
      .upsert(
        {
          user_id: auth.userId,
          provider: 'wordpress',
          provider_account_id: info.providerAccountId,
          account_name: accountName,
          account_metadata: {
            siteUrl: info.siteUrl,
            home: info.home,
            siteName: info.siteName,
            username: info.username,
            ...(info.avatar === undefined ? {} : { avatar: info.avatar }),
          },
          encrypted_tokens: encrypted,
          needs_reconnect: false,
        },
        { onConflict: 'user_id,provider,provider_account_id' },
      )
      .select('id')
      .single();

    if (upsertError || !upserted) {
      await reportProfileFetchFailed(
        'wordpress',
        'connect',
        upsertError ?? new Error('Could not save the WordPress account.'),
        auth.userId,
      );
      return routeErrorResponse(500, 'Could not save the WordPress account.', ROUTE, {
        cause: upsertError,
        metadata: { user_id: auth.userId },
      });
    }

    return NextResponse.json({
      success: true,
      accountId: upserted.id,
      providerAccountId: info.providerAccountId,
      siteUrl: info.siteUrl,
      home: info.home,
      siteName: info.siteName,
      username: info.username,
      ...(info.avatar === undefined ? {} : { avatar: info.avatar }),
    });
  } catch (error) {
    await reportProfileFetchFailed('wordpress', 'connect', error, auth.userId);
    return routeErrorResponse(500, errorMessage(ERROR_CODES.WORDPRESS_CONNECT_FAILED), ROUTE, {
      cause: error,
      code: ERROR_CODES.WORDPRESS_CONNECT_FAILED,
      metadata: { user_id: auth.userId },
      logMessage: 'WordPress connection failed.',
    });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
