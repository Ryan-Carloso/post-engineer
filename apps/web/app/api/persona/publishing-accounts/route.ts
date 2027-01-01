import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import {
  getPersonaDefaultAccounts,
  setPersonaDefaultAccounts,
} from '@/lib/persona-publishing-accounts';
import { parsePersonaPublishingAccountsQuery } from '@/lib/contracts/accounts';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { z } from 'zod';
import { readRequestJson } from '@/lib/request-body';

const MAX_ACCOUNTS_PER_NETWORK = 200;

const publishingAccountsBodySchema = z.object({
  accounts: z.record(z.string(), z.array(z.string()).max(MAX_ACCOUNTS_PER_NETWORK)),
});

function invalidAccountsMessage(accounts: unknown): string {
  if (typeof accounts !== 'object' || accounts === null || Array.isArray(accounts)) {
    return 'accounts must be an object mapping providers to account id arrays.';
  }
  for (const [provider, ids] of Object.entries(accounts)) {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
      return `Accounts for ${provider} must be an array of account ids.`;
    }
    if (ids.length > MAX_ACCOUNTS_PER_NETWORK) {
      return `Accounts for ${provider} must have at most ${MAX_ACCOUNTS_PER_NETWORK} account ids.`;
    }
  }
  return 'accounts must be an object mapping providers to account id arrays.';
}

const ROUTE = 'GET /api/persona/publishing-accounts';
const PUT_ROUTE = 'PUT /api/persona/publishing-accounts';

function codedError(
  route: string,
  status: number,
  code: string,
  message: string,
  field: string,
): NextResponse {
  const errorCode =
    code === 'PERSONA_NOT_FOUND'
      ? ERROR_CODES.PERSONA_NOT_FOUND
      : code === 'INVALID_PROVIDER_ACCOUNT'
        ? ERROR_CODES.INVALID_PROVIDER_ACCOUNT
        : ERROR_CODES.VALIDATION_FAILED;
  return apiErrorResponse(status, message, { route, code: errorCode, field });
}

function libErrorToResponse(route: string, error: unknown): NextResponse {
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : null;
  const message = error instanceof Error ? error.message : 'Failed to load publishing accounts.';
  if (code === 'PERSONA_NOT_FOUND') {
    return codedError(route, 404, code, message, 'personaId');
  }
  if (code === 'INVALID_PROVIDER_ACCOUNT') {
    return codedError(route, 400, code, message, 'accounts');
  }
  if (code === 'VALIDATION_FAILED' || code === 'INVALID_PARAMS') {
    return codedError(route, 400, 'VALIDATION_FAILED', message, 'accounts');
  }
  logger.error('[api/persona/publishing-accounts] lookup failed', error, { route });
  return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
    route,
    code: ERROR_CODES.INTERNAL_ERROR,
  });
}

interface RouteContext {
  auth: { userId: string; isApiKey?: boolean; isOAuth?: boolean };
  supabase: SupabaseClient;
  personaId: string;
}

async function resolveContext(request: Request, route: string): Promise<RouteContext | NextResponse> {
  const session = await requireSupabaseSession(request);
  if (session.error || !session.auth) {
    return session.error ?? apiErrorResponse(401, 'Unauthorized.', { route });
  }
  const auth = session.auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.publishingAccounts, auth.userId);
  if (limited) return limited;
  const supabase =
    auth.isApiKey === true || auth.isOAuth === true
      ? createSupabaseServiceClient()
      : await createSupabaseServerClient();

  const parsed = parsePersonaPublishingAccountsQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return apiErrorResponse(400, parsed.error, {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'personaId',
    });
  }
  const personaId = parsed.personaId;
  return { auth, supabase, personaId };
}

async function getHandler(request: Request): Promise<NextResponse> {
  const ctx = await resolveContext(request, ROUTE);
  if (ctx instanceof NextResponse) return ctx;
  try {
    const defaults = await getPersonaDefaultAccounts(ctx.supabase, ctx.personaId, ctx.auth.userId);
    return NextResponse.json({ success: true, defaults });
  } catch (error) {
    return libErrorToResponse(ROUTE, error);
  }
}

async function putHandler(request: Request): Promise<NextResponse> {
  const ctx = await resolveContext(request, PUT_ROUTE);
  if (ctx instanceof NextResponse) return ctx;

  const read = await readRequestJson(request, PUT_ROUTE, {
    malformed: () => apiErrorResponse(400, 'Request body must be valid JSON.', {
      route: PUT_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'accounts',
    }),
  });
  if (!read.ok) return read.response;
  const body = read.value;
  const parsedBody = publishingAccountsBodySchema.safeParse(body);
  if (!parsedBody.success) {
    return apiErrorResponse(400, invalidAccountsMessage((body as { accounts?: unknown } | null)?.accounts), {
      route: PUT_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'accounts',
    });
  }
  const accounts = parsedBody.data.accounts;

  try {
    const defaults = await setPersonaDefaultAccounts({
      supabase: createSupabaseServiceClient(),
      userId: ctx.auth.userId,
      personaId: ctx.personaId,
      accounts,
    });
    return NextResponse.json({ success: true, defaults });
  } catch (error) {
    return libErrorToResponse(PUT_ROUTE, error);
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const PUT = withApiErrorReporting(PUT_ROUTE, putHandler, { getUserId: resolveReportingUserId });
