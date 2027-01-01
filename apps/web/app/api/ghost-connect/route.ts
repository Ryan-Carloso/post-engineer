import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireWebSession } from '@/lib/request-auth';
import { encryptTokens } from '@/lib/token-crypto';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { GhostError } from '@/lib/errors';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { parseConnectFields } from '@/lib/connect-fields';
import { GhostConnectBodySchema } from '@/lib/contracts/accounts';
import {
  fetchGhostSite,
  normalizeGhostAdminUrl,
  parseGhostAdminKey,
  type GhostAdminKey,
  type GhostSiteInfo,
} from '@/lib/ghost';

const ROUTE = 'POST /api/ghost-connect';

async function readCredentials(request: Request): Promise<
  | { ok: true; adminBase: string; key: GhostAdminKey; rawKey: string }
  | { ok: false; response: NextResponse }
> {
  const read = await parseConnectFields(request, ['adminApiUrl', 'adminApiKey']);
  if (!read.ok) {
    return {
      ok: false,
      response: routeErrorResponse(400, read.error, ROUTE, {
        code: ERROR_CODES.VALIDATION_FAILED,
        field: read.field,
      }),
    };
  }
  const parsed = GhostConnectBodySchema.safeParse(read.fields);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = String(issue.path[0] ?? 'body');
    return {
      ok: false,
      response: routeErrorResponse(400, issue.message, ROUTE, {
        code: ERROR_CODES.VALIDATION_FAILED,
        field,
      }),
    };
  }
  const adminBase = normalizeGhostAdminUrl(parsed.data.adminApiUrl);
  if (adminBase === null) {
    return {
      ok: false,
      response: routeErrorResponse(400, errorMessage(ERROR_CODES.GHOST_INVALID_ADMIN_URL), ROUTE, {
        code: ERROR_CODES.GHOST_INVALID_ADMIN_URL,
        field: 'adminApiUrl',
      }),
    };
  }
  const rawKey = parsed.data.adminApiKey.trim();
  const key = parseGhostAdminKey(rawKey);
  if (key === null) {
    return {
      ok: false,
      response: routeErrorResponse(400, errorMessage(ERROR_CODES.GHOST_INVALID_API_KEY), ROUTE, {
        code: ERROR_CODES.GHOST_INVALID_API_KEY,
        field: 'adminApiKey',
      }),
    };
  }
  return { ok: true, adminBase, key, rawKey };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mergedAccountMetadata(existing: unknown, adminBase: string, site: GhostSiteInfo): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    ...(isRecord(existing) ? existing : {}),
    adminApiUrl: adminBase,
    siteTitle: site.title,
    siteUrl: site.url,
  };
  if (site.icon === undefined) delete metadata.icon;
  else metadata.icon = site.icon;
  return metadata;
}

function ghostConnectErrorResponse(error: GhostError, userId: string): NextResponse {
  switch (error.code) {
    case 'invalid_url':
      return routeErrorResponse(400, errorMessage(ERROR_CODES.GHOST_INVALID_ADMIN_URL), ROUTE, {
        cause: error,
        code: ERROR_CODES.GHOST_INVALID_ADMIN_URL,
        field: 'adminApiUrl',
        metadata: { user_id: userId },
      });
    case 'invalid_key':
      return routeErrorResponse(400, errorMessage(ERROR_CODES.GHOST_INVALID_API_KEY), ROUTE, {
        cause: error,
        code: ERROR_CODES.GHOST_INVALID_API_KEY,
        field: 'adminApiKey',
        metadata: { user_id: userId },
      });
    case 'url_not_allowed':
      return routeErrorResponse(400, errorMessage(ERROR_CODES.GHOST_URL_NOT_ALLOWED), ROUTE, {
        cause: error,
        code: ERROR_CODES.GHOST_URL_NOT_ALLOWED,
        field: 'adminApiUrl',
        metadata: { user_id: userId },
      });
    case 'unauthorized':
      return routeErrorResponse(422, errorMessage(ERROR_CODES.GHOST_CREDENTIAL_REJECTED), ROUTE, {
        cause: error,
        code: ERROR_CODES.GHOST_CREDENTIAL_REJECTED,
        field: 'adminApiKey',
        metadata: { user_id: userId },
      });
    case 'forbidden':
      return routeErrorResponse(403, errorMessage(ERROR_CODES.GHOST_ACCESS_FORBIDDEN), ROUTE, {
        cause: error,
        code: ERROR_CODES.GHOST_ACCESS_FORBIDDEN,
        field: 'adminApiKey',
        metadata: { user_id: userId },
      });
    case 'not_found':
      return routeErrorResponse(404, errorMessage(ERROR_CODES.GHOST_SITE_NOT_FOUND), ROUTE, {
        cause: error,
        code: ERROR_CODES.GHOST_SITE_NOT_FOUND,
        field: 'adminApiUrl',
        metadata: { user_id: userId },
      });
    case 'invalid_response':
      return routeErrorResponse(422, errorMessage(ERROR_CODES.GHOST_INVALID_RESPONSE), ROUTE, {
        cause: error,
        code: ERROR_CODES.GHOST_INVALID_RESPONSE,
        field: 'adminApiUrl',
        metadata: { user_id: userId },
      });
    default:
      return routeErrorResponse(502, errorMessage(ERROR_CODES.GHOST_UNAVAILABLE), ROUTE, {
        cause: error,
        code: ERROR_CODES.GHOST_UNAVAILABLE,
        field: 'adminApiUrl',
        metadata: { user_id: userId },
      });
  }
}

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.ghostConnect);
  if (limited) return limited;

  const { auth, error: authError } = await requireWebSession(request, { confirmSession: true });
  if (authError || !auth) {
    return authError ?? routeErrorResponse(401, 'Authentication required.', ROUTE);
  }

  const credentials = await readCredentials(request);
  if (!credentials.ok) return credentials.response;
  const { adminBase, key, rawKey } = credentials;

  const supabase = createSupabaseServiceClient();

  try {
    const site = await fetchGhostSite(adminBase, key);
    const encrypted = encryptTokens(
      {
        access_token: rawKey,
        token_type: 'ghost_admin_api_key',
        admin_api_url: adminBase,
      },
      { purpose: 'social-account-tokens', userId: auth.userId, provider: 'ghost', accountId: adminBase },
    );

    const { data: existing, error: existingError } = await supabase
      .from('social_accounts')
      .select('account_metadata')
      .eq('user_id', auth.userId)
      .eq('provider', 'ghost')
      .eq('provider_account_id', adminBase)
      .maybeSingle();
    if (existingError) {
      await reportProfileFetchFailed('ghost', 'connect', existingError, auth.userId);
      return routeErrorResponse(500, 'Could not save the Ghost account.', ROUTE, {
        cause: existingError,
        metadata: { user_id: auth.userId },
      });
    }

    const { data: upserted, error: upsertError } = await supabase
      .from('social_accounts')
      .upsert(
        {
          user_id: auth.userId,
          provider: 'ghost',
          provider_account_id: adminBase,
          account_name: site.title,
          account_metadata: mergedAccountMetadata(isRecord(existing) ? existing.account_metadata : undefined, adminBase, site),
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
        metadata: { user_id: auth.userId },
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
      return ghostConnectErrorResponse(error, auth.userId);
    }
    return routeErrorResponse(500, 'Could not connect the Ghost account.', ROUTE, {
      cause: error,
      metadata: { user_id: auth.userId },
      logMessage: 'Ghost connection failed.',
    });
  }
}

export const POST = withApiErrorReporting('POST /api/ghost-connect', postHandler, { getUserId: resolveReportingUserId });
