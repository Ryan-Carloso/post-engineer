import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { encryptTokens } from '@/lib/token-crypto';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { GhostError } from '@/lib/errors';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { readConnectFields } from '@/lib/connect-fields';
import { GhostConnectBodySchema } from '@/lib/contracts/accounts';
import {
  fetchGhostSite,
  normalizeGhostAdminUrl,
  parseGhostAdminKey,
  type GhostAdminKey,
} from '@/lib/ghost';

const ROUTE = 'POST /api/ghost-connect';

async function readCredentials(request: Request): Promise<
  | { ok: true; adminBase: string; key: GhostAdminKey; rawKey: string }
  | { ok: false; status: number; message: string; code: string; field: string }
> {
  const read = await readConnectFields(request, ['adminApiUrl', 'adminApiKey']);
  if (!read.ok) {
    return { ok: false, status: 400, message: read.error, code: ERROR_CODES.VALIDATION_FAILED, field: read.field };
  }
  const parsed = GhostConnectBodySchema.safeParse(read.fields);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = String(issue.path[0] ?? 'body');
    return {
      ok: false,
      status: 400,
      message: issue.message,
      code: ERROR_CODES.VALIDATION_FAILED,
      field,
    };
  }
  const adminBase = normalizeGhostAdminUrl(parsed.data.adminApiUrl);
  if (adminBase === null) {
    return {
      ok: false,
      status: 400,
      message: errorMessage(ERROR_CODES.GHOST_INVALID_ADMIN_URL),
      code: ERROR_CODES.GHOST_INVALID_ADMIN_URL,
      field: 'adminApiUrl',
    };
  }
  const rawKey = parsed.data.adminApiKey.trim();
  const key = parseGhostAdminKey(rawKey);
  if (key === null) {
    return {
      ok: false,
      status: 400,
      message: errorMessage(ERROR_CODES.GHOST_INVALID_API_KEY),
      code: ERROR_CODES.GHOST_INVALID_API_KEY,
      field: 'adminApiKey',
    };
  }
  return { ok: true, adminBase, key, rawKey };
}

function ghostConnectErrorDetails(error: GhostError): {
  status: number;
  code: (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
  field?: string;
} {
  switch (error.code) {
    case 'invalid_url':
      return { status: 400, code: ERROR_CODES.GHOST_INVALID_ADMIN_URL, field: 'adminApiUrl' };
    case 'invalid_key':
      return { status: 400, code: ERROR_CODES.GHOST_INVALID_API_KEY, field: 'adminApiKey' };
    case 'url_not_allowed':
      return { status: 400, code: ERROR_CODES.GHOST_URL_NOT_ALLOWED, field: 'adminApiUrl' };
    case 'unauthorized':
      return { status: 422, code: ERROR_CODES.GHOST_CREDENTIAL_REJECTED, field: 'adminApiKey' };
    case 'forbidden':
      return { status: 403, code: ERROR_CODES.GHOST_ACCESS_FORBIDDEN, field: 'adminApiKey' };
    case 'not_found':
      return { status: 404, code: ERROR_CODES.GHOST_SITE_NOT_FOUND, field: 'adminApiUrl' };
    case 'invalid_response':
      return { status: 422, code: ERROR_CODES.GHOST_INVALID_RESPONSE, field: 'adminApiUrl' };
    default:
      return { status: 502, code: ERROR_CODES.GHOST_UNAVAILABLE, field: 'adminApiUrl' };
  }
}

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.ghostConnect);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) {
    return routeErrorResponse(401, 'Authentication required.', ROUTE);
  }

  const credentials = await readCredentials(request);
  if (!credentials.ok) {
    return routeErrorResponse(credentials.status, credentials.message, ROUTE, {
      code: credentials.code,
      field: credentials.field,
    });
  }
  const { adminBase, key, rawKey } = credentials;

  const supabase = createSupabaseServiceClient();

  try {
    const site = await fetchGhostSite(adminBase, key);
    const encrypted = encryptTokens({
      access_token: rawKey,
      token_type: 'ghost_admin_api_key',
      admin_api_url: adminBase,
    });

    const { data: upserted, error: upsertError } = await supabase
      .from('social_accounts')
      .upsert(
        {
          user_id: auth.userId,
          provider: 'ghost',
          provider_account_id: adminBase,
          account_name: site.title,
          account_metadata: {
            adminApiUrl: adminBase,
            siteTitle: site.title,
            siteUrl: site.url,
            ...(site.icon === undefined ? {} : { icon: site.icon }),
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
        'ghost',
        'connect',
        upsertError ?? new Error('Could not save the Ghost account.'),
        auth.userId,
      );
      return routeErrorResponse(500, 'Could not save the Ghost account.', ROUTE, {
        cause: upsertError,
        metadata: { userId: auth.userId },
      });
    }

    reportProfileFetched('ghost', 'connect', {
      accountName: site.title,
      pictureUrl: site.icon ?? null,
    });
    return NextResponse.json({
      success: true,
      accountId: upserted.id,
      siteTitle: site.title,
      siteUrl: site.url,
    });
  } catch (error) {
    await reportProfileFetchFailed('ghost', 'connect', error, auth.userId);
    if (error instanceof GhostError) {
      const details = ghostConnectErrorDetails(error);
      return routeErrorResponse(details.status, errorMessage(details.code), ROUTE, {
        cause: error,
        code: details.code,
        ...(details.field === undefined ? {} : { field: details.field }),
        metadata: { userId: auth.userId },
      });
    }
    return routeErrorResponse(500, 'Could not connect the Ghost account.', ROUTE, {
      cause: error,
      metadata: { userId: auth.userId },
      logMessage: 'Ghost connection failed.',
    });
  }
}

export const POST = withApiErrorReporting('POST /api/ghost-connect', postHandler, { getUserId: resolveReportingUserId });
