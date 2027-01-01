import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { PROVIDER_CONNECT_REQUIREMENT } from '@/lib/contracts/providers';
import { resetYouTubeRetentionWindows } from '@/lib/metrics/reset-retention';
import {
  claimPendingConfirmation,
  readPendingConfirmation,
  restorePendingConfirmation,
} from '@/lib/oauth/pending-confirmation';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { touchSocialAccount, upsertSocialAccount, type AccountProvider } from '@/lib/social-accounts';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { readRequestJson } from '@/lib/request-body';

const ROUTE_GET = 'GET /api/account/connect/confirm';
const ROUTE_POST = 'POST /api/account/connect/confirm';

const confirmBodySchema = z
  .object({
    state: z.string().trim().min(1),
    action: z.enum(['confirm', 'cancel']),
  })
  .strict();

function confirmationExpired(route: string): NextResponse {
  return apiErrorResponse(410, errorMessage(ERROR_CODES.OAUTH_CONFIRMATION_EXPIRED), {
    route,
    code: ERROR_CODES.OAUTH_CONFIRMATION_EXPIRED,
  });
}

function displayNameFor(provider: string): string {
  const requirement = (PROVIDER_CONNECT_REQUIREMENT as Record<string, { displayName: string }>)[provider];
  return requirement?.displayName ?? provider;
}

async function getHandler(request: NextRequest): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.oauthPendingConfirm);
  if (limited) return limited;

  const { auth, error: authError } = await requireWebSession(request);
  if (authError || !auth) return authError;

  const state = new URL(request.url).searchParams.get('state');
  if (state === null || state.trim() === '') {
    return apiErrorResponse(400, errorMessage(ERROR_CODES.VALIDATION_FAILED), {
      route: ROUTE_GET,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'state',
    });
  }

  try {
    const pending = await readPendingConfirmation(createSupabaseServiceClient(), state, auth.userId);
    if (pending === null) return confirmationExpired(ROUTE_GET);
    return NextResponse.json({
      success: true,
      provider: pending.provider,
      displayName: displayNameFor(pending.provider),
      accounts: pending.accounts.map((account) => ({
        providerAccountId: account.providerAccountId,
        accountName: account.accountName,
      })),
    });
  } catch (error) {
    logger.error('[account/connect/confirm] pending read failed', error);
    return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE_GET,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }
}

type ConfirmBody = z.infer<typeof confirmBodySchema>;
type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;
type ClaimedConfirmation = NonNullable<Awaited<ReturnType<typeof claimPendingConfirmation>>>;

async function parseConfirmBody(request: NextRequest): Promise<ConfirmBody | NextResponse> {
  const read = await readRequestJson(request, ROUTE_POST, {
    malformed: () => apiErrorResponse(400, errorMessage(ERROR_CODES.VALIDATION_FAILED), {
      route: ROUTE_POST,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'body',
    }),
  });
  if (!read.ok) return read.response;
  const body = read.value;
  const parsed = confirmBodySchema.safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') ?? 'state';
    return apiErrorResponse(400, errorMessage(ERROR_CODES.VALIDATION_FAILED), {
      route: ROUTE_POST,
      code: ERROR_CODES.VALIDATION_FAILED,
      field,
    });
  }
  return parsed.data;
}

async function saveClaimedAccounts(
  supabase: ServiceClient,
  userId: string,
  claimed: ClaimedConfirmation,
): Promise<void> {
  const provider = claimed.provider as AccountProvider;
  for (const account of claimed.accounts) {
    await upsertSocialAccount(supabase, {
      userId,
      provider,
      providerAccountId: account.providerAccountId,
      accountName: account.accountName,
      accountMetadata: account.accountMetadata,
      tokens: account.tokens,
      tokenExpiresAt: account.tokenExpiresAt,
    });
    try {
      await touchSocialAccount(supabase, userId, provider, account.providerAccountId);
      if (provider === 'youtube') {
        await resetYouTubeRetentionWindows(userId, account.providerAccountId);
      }
    } catch (touchError) {
      logger.warn('[account/connect/confirm] post-save touch failed', {
        error: touchError instanceof Error ? touchError.message : 'unknown',
        provider: claimed.provider,
        user_id: userId,
      });
    }
  }
}

async function postHandler(request: NextRequest): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.oauthPendingConfirm);
  if (limited) return limited;

  const { auth, error: authError } = await requireWebSession(request);
  if (authError || !auth) return authError;

  const parsed = await parseConfirmBody(request);
  if (!('state' in parsed)) return parsed;

  const supabase = createSupabaseServiceClient();
  let claimed: Awaited<ReturnType<typeof claimPendingConfirmation>>;
  try {
    claimed = await claimPendingConfirmation(supabase, parsed.state, auth.userId);
  } catch (error) {
    logger.error('[account/connect/confirm] pending claim failed', error);
    return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE_POST,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }
  if (claimed === null) return confirmationExpired(ROUTE_POST);

  if (parsed.action === 'cancel') {
    return NextResponse.json({ success: true, cancelled: true });
  }

  try {
    await saveClaimedAccounts(supabase, auth.userId, claimed);
  } catch (error) {
    logger.error('[account/connect/confirm] pending save failed', error);
    try {
      await restorePendingConfirmation(supabase, claimed.row);
    } catch (restoreError) {
      logger.error('[account/connect/confirm] pending restore failed', restoreError);
    }
    return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE_POST,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }

  return NextResponse.json({
    success: true,
    accounts: claimed.accounts.map((account) => ({
      providerAccountId: account.providerAccountId,
      accountName: account.accountName,
    })),
  });
}

export const GET = withApiErrorReporting(ROUTE_GET, getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting(ROUTE_POST, postHandler, { getUserId: resolveReportingUserId });
