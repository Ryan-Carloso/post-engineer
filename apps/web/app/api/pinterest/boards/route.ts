import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { createPinterestBoard, fetchPinterestBoards } from '@/lib/pinterest';
import { savePinterestDefaultBoard } from '@/lib/pinterest-default-board';
import { getValidPinterestAccessToken, getValidPinterestAccessTokenForBoards } from '@/lib/pinterest-tokens';
import { AccountNotFoundError, PinterestError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { CreatePinterestBoardBodySchema, parseListPinterestBoardsQuery, SetPinterestDefaultBoardBodySchema } from '@/lib/contracts/accounts';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { readRequestJson } from '@/lib/request-body';

type BoardsRoute = 'GET /api/pinterest/boards' | 'POST /api/pinterest/boards' | 'PUT /api/pinterest/boards';

function boardsFailure(error: unknown, route: BoardsRoute, accountId: string, message: string): NextResponse {
  if (error instanceof AccountNotFoundError) {
    return apiErrorResponse(404, 'Pinterest account not found.', {
      route,
      code: 'ACCOUNT_NOT_FOUND',
      metadata: { account_id: accountId },
    });
  }
  if (error instanceof PinterestError) {
    logger.warn('[pinterest/boards] Pinterest request failed', { metadata: { error: error.message } });
    return apiErrorResponse(error.statusCode === 401 ? 401 : 502, message, { route });
  }
  logger.error('[pinterest/boards] failed', error);
  return apiErrorResponse(500, message, { route, code: 'INTERNAL_ERROR' });
}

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
    return boardsFailure(error, 'GET /api/pinterest/boards', accountId, 'Failed to list Pinterest boards.');
  }
}

async function putHandler(request: NextRequest) {
  const route = 'PUT /api/pinterest/boards';
  const limited = await applyRateLimit(request, RATE_LIMITS.pinterestBoards);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const read = await readRequestJson(request, route);
  if (!read.ok) return read.response;
  const body = read.value;
  const parsed = SetPinterestDefaultBoardBodySchema.safeParse(body);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    return apiErrorResponse(400, issue.message, { route, code: 'VALIDATION_FAILED', field: issue.path.join('.') });
  }
  const accountId = parsed.data.accountId.trim();
  const boardId = parsed.data.boardId.trim();

  try {
    const accessToken = await getValidPinterestAccessToken(createSupabaseServiceClient(), auth.userId, accountId);
    const found = (await fetchPinterestBoards(accessToken)).find((board) => board.id === boardId);
    if (found === undefined) {
      return apiErrorResponse(400, 'This board does not belong to the Pinterest account.', {
        route,
        code: 'VALIDATION_FAILED',
        field: 'boardId',
      });
    }
    const board = { id: found.id, name: found.name ?? found.id };
    await savePinterestDefaultBoard(auth.userId, accountId, board);
    return NextResponse.json({ success: true, board });
  } catch (error) {
    return boardsFailure(error, route, accountId, 'Failed to save the Pinterest board.');
  }
}

async function postHandler(request: NextRequest) {
  const route = 'POST /api/pinterest/boards';
  const limited = await applyRateLimit(request, RATE_LIMITS.pinterestBoardCreate);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const read = await readRequestJson(request, route);
  if (!read.ok) return read.response;
  const body = read.value;
  const parsed = CreatePinterestBoardBodySchema.safeParse(body);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    return apiErrorResponse(400, issue.message, { route, code: 'VALIDATION_FAILED', field: issue.path.join('.') });
  }
  const accountId = parsed.data.accountId.trim();
  const name = parsed.data.name.trim();

  try {
    const accessToken = await getValidPinterestAccessToken(createSupabaseServiceClient(), auth.userId, accountId);
    const created = await createPinterestBoard(accessToken, name);
    const board = { id: created.id, name: created.name ?? name };
    await savePinterestDefaultBoard(auth.userId, accountId, board);
    return NextResponse.json({ success: true, board }, { status: 201 });
  } catch (error) {
    return boardsFailure(error, route, accountId, 'Failed to create the Pinterest board.');
  }
}

export const GET = withApiErrorReporting('GET /api/pinterest/boards', getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting('POST /api/pinterest/boards', postHandler, { getUserId: resolveReportingUserId });
export const PUT = withApiErrorReporting('PUT /api/pinterest/boards', putHandler, { getUserId: resolveReportingUserId });
