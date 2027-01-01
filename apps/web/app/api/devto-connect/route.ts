import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireWebSession } from '@/lib/request-auth';
import { encryptTokens } from '@/lib/token-crypto';
import { DevtoError } from '@/lib/errors';
import { getDevtoUser } from '@/lib/devto';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { parseConnectFields } from '@/lib/connect-fields';
import { DevtoConnectBodySchema } from '@/lib/contracts/accounts';

const ROUTE = 'POST /api/devto-connect';

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.devtoConnect);
  if (limited) return limited;

  const { auth, error: authError } = await requireWebSession(request, { confirmSession: true });
  if (authError || !auth) {
    return authError ?? routeErrorResponse(401, 'Authentication required.', ROUTE);
  }

  const read = await parseConnectFields(request, ['apiKey']);
  if (!read.ok) {
    return routeErrorResponse(400, read.error, ROUTE, { field: read.field });
  }
  const parsed = DevtoConnectBodySchema.safeParse(read.fields);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? 'Dev.to API key is required.';
    return routeErrorResponse(400, message, ROUTE, { field: 'apiKey' });
  }
  const apiKey = parsed.data.apiKey.trim();
  if (!/^\S+$/.test(apiKey)) {
    return routeErrorResponse(400, 'Dev.to API key must not contain spaces.', ROUTE, { field: 'apiKey' });
  }

  const supabase = createSupabaseServiceClient();

  try {
    const user = await getDevtoUser(apiKey);
    reportProfileFetched('devto', 'connect', {
      accountName: user.username,
      pictureUrl: user.profileImage === '' ? null : user.profileImage,
    });

    const encrypted = encryptTokens(
      {
        access_token: apiKey,
        token_type: 'devto_api_key',
        username: user.username,
        devto_user_id: user.id,
      },
      { purpose: 'social-account-tokens', userId: auth.userId, provider: 'devto', accountId: user.id },
    );

    const { data: upserted, error: upsertError } = await supabase
      .from('social_accounts')
      .upsert(
        {
          user_id: auth.userId,
          provider: 'devto',
          provider_account_id: user.id,
          account_name: user.name,
          account_metadata: {
            username: user.username,
            name: user.name,
            profile_image: user.profileImage,
          },
          encrypted_tokens: encrypted,
          needs_reconnect: false,
        },
        { onConflict: 'user_id,provider,provider_account_id' },
      )
      .select('id')
      .single();

    if (upsertError || !upserted) {
      await reportProfileFetchFailed('devto', 'connect', upsertError ?? new Error('Could not save the Dev.to account.'), auth.userId);
      return routeErrorResponse(500, 'Could not save the Dev.to account.', ROUTE, {
        cause: upsertError,
        metadata: { user_id: auth.userId },
      });
    }

    return NextResponse.json({
      success: true,
      accountId: upserted.id,
      providerAccountId: user.id,
      username: user.username,
    });
  } catch (error) {
    await reportProfileFetchFailed('devto', 'connect', error, auth.userId);
    return devtoConnectErrorResponse(error, auth.userId);
  }
}

function devtoConnectErrorResponse(error: unknown, userId: string): NextResponse {
  if (error instanceof DevtoError && error.code === 'invalid_credentials') {
    return routeErrorResponse(422, errorMessage(ERROR_CODES.DEVTO_CREDENTIAL_REJECTED), ROUTE, {
      cause: error,
      code: ERROR_CODES.DEVTO_CREDENTIAL_REJECTED,
      metadata: { user_id: userId },
    });
  }
  if (error instanceof DevtoError && error.code === 'rate_limited') {
    return routeErrorResponse(429, errorMessage(ERROR_CODES.DEVTO_RATE_LIMITED), ROUTE, {
      cause: error,
      code: ERROR_CODES.DEVTO_RATE_LIMITED,
      metadata: { user_id: userId },
    });
  }
  if (error instanceof DevtoError && (error.code === 'transient' || error.code === 'invalid_response')) {
    return routeErrorResponse(502, 'Could not connect the Dev.to account.', ROUTE, {
      cause: error,
      metadata: { user_id: userId },
      logMessage: 'Dev.to connection failed.',
    });
  }
  return routeErrorResponse(500, 'Could not connect the Dev.to account.', ROUTE, {
    cause: error,
    metadata: { user_id: userId },
    logMessage: 'Dev.to connection failed.',
  });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
