import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { fetchPinterestBoards } from '@/lib/pinterest';
import { getValidPinterestAccessTokenForBoards } from '@/lib/pinterest-tokens';
import { AccountNotFoundError, PinterestError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { parseListPinterestBoardsQuery } from '@/lib/contracts/accounts';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';

async function getHandler(request: NextRequest) {
  const limited = await applyRateLimit(request, RATE_LIMITS.pinterestBoards);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const parsed = parseListPinterestBoardsQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return apiErrorResponse(400, parsed.error, { route: 'GET /api/pinterest/boards', field: 'accountId' });
  }
  const accountId = parsed.accountId;

  try {
    const supabase = createSupabaseServiceClient();
    const accessToken = await getValidPinterestAccessTokenForBoards(supabase, auth.userId, accountId.trim());
    const boards = await fetchPinterestBoards(accessToken);
    return NextResponse.json({ success: true, boards });
  } catch (error) {
    if (error instanceof AccountNotFoundError) {
      return apiErrorResponse(404, 'Pinterest account not found.', {
        route: 'GET /api/pinterest/boards',
        code: 'ACCOUNT_NOT_FOUND',
        metadata: { account_id: accountId },
      });
    }
    if (error instanceof PinterestError) {
      logger.warn('[pinterest/boards] Pinterest request failed', { metadata: { error: error.message } });
      return apiErrorResponse(error.statusCode === 401 ? 401 : 502, 'Failed to list Pinterest boards.', {
        route: 'GET /api/pinterest/boards',
      });
    }
    logger.error('[pinterest/boards] failed', error);
    return apiErrorResponse(500, 'Failed to list Pinterest boards.', {
      route: 'GET /api/pinterest/boards',
      code: 'INTERNAL_ERROR',
    });
  }
}

export const GET = withApiErrorReporting('GET /api/pinterest/boards', getHandler, { getUserId: resolveReportingUserId });
