import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/api-error';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { consumeBloggerPendingState, readBloggerPendingSelection, type BloggerPendingSelection } from '@/lib/blogger-pending';
import { fetchBloggerBlogInfo, type BloggerBlog } from '@/lib/blogger';
import { isServerMisconfig } from '@/lib/account-break';
import { upsertSocialAccount, type SocialTokenPayload } from '@/lib/social-accounts';

const ROUTE = 'POST /api/blogger-connect/select';

const selectSchema = z
  .object({
    state: z.string().trim().min(1),
    blogId: z.string().trim().min(1),
  })
  .strict();

async function readBody(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function selectionExpired(): NextResponse {
  return apiErrorResponse(410, errorMessage(ERROR_CODES.BLOGGER_BLOG_SELECTION_EXPIRED), {
    route: ROUTE,
    code: ERROR_CODES.BLOGGER_BLOG_SELECTION_EXPIRED,
  });
}

function blogNotAvailable(): NextResponse {
  return apiErrorResponse(404, errorMessage(ERROR_CODES.BLOGGER_BLOG_NOT_AVAILABLE), {
    route: ROUTE,
    code: ERROR_CODES.BLOGGER_BLOG_NOT_AVAILABLE,
  });
}

async function parsedSelection(request: NextRequest): Promise<{ state: string; blogId: string } | NextResponse> {
  const parsed = selectSchema.safeParse(await readBody(request));
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const firstPath = issue === undefined ? undefined : issue.path[0];
  const field = firstPath === undefined ? 'body' : String(firstPath);
  return apiErrorResponse(400, errorMessage(ERROR_CODES.VALIDATION_FAILED), {
    route: ROUTE,
    code: ERROR_CODES.VALIDATION_FAILED,
    field,
  });
}

interface ResolvedSelection {
  selection: BloggerPendingSelection;
  accessToken: string;
  blog: BloggerBlog;
}

async function reportConnectFailure(error: unknown, userId: string): Promise<void> {
  if (isServerMisconfig(error)) return;
  await reportProfileFetchFailed('blogger', 'connect', error, userId);
}

async function resolveSelection(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  state: string,
  userId: string,
  blogId: string,
): Promise<ResolvedSelection | NextResponse> {
  const selection = await readBloggerPendingSelection(supabase, state, userId);
  if (selection === null) return selectionExpired();
  const selected = selection.blogs.find((blog) => blog.id === blogId);
  if (selected === undefined) return blogNotAvailable();
  const accessToken = selection.tokens.access_token;
  if (typeof accessToken !== 'string' || accessToken === '') return selectionExpired();
  try {
    const blog = await fetchBloggerBlogInfo(selected.id, accessToken);
    return { selection, accessToken, blog };
  } catch (error) {
    logger.warn('[blogger-connect/select] blog validation failed', {
      error: error instanceof Error ? error.message : 'unknown',
    });
    await reportConnectFailure(error, userId);
    return apiErrorResponse(502, errorMessage(ERROR_CODES.BLOGGER_BLOG_CONNECT_FAILED), {
      route: ROUTE,
      code: ERROR_CODES.BLOGGER_BLOG_CONNECT_FAILED,
    });
  }
}

function tokenExpiresAtOf(tokens: SocialTokenPayload): Date | null {
  return typeof tokens.expiry_date === 'number' && Number.isFinite(tokens.expiry_date)
    ? new Date(tokens.expiry_date)
    : null;
}

function accountMetadataOf(blog: BloggerBlog, profileSyncedAt: string): Record<string, unknown> {
  return {
    blogId: blog.id,
    blogName: blog.name,
    blogUrl: blog.url,
    customDomain: blog.customDomain,
    ...(blog.avatarUrl === null ? {} : { profilePictureUrl: blog.avatarUrl }),
    profileSyncedAt,
  };
}

function socialTokensOf(
  accessToken: string,
  stored: SocialTokenPayload,
  expiresAt: Date | null,
): SocialTokenPayload {
  return {
    access_token: accessToken,
    ...(typeof stored.refresh_token === 'string' && stored.refresh_token !== ''
      ? { refresh_token: stored.refresh_token }
      : {}),
    token_type: typeof stored.token_type === 'string' ? stored.token_type : 'Bearer',
    ...(typeof stored.scope === 'string' && stored.scope !== '' ? { scope: stored.scope } : {}),
    ...(expiresAt === null ? {} : { expiry_date: expiresAt.getTime() }),
  };
}

async function connectSelectedBlog(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  state: string,
  blogId: string,
): Promise<NextResponse> {
  const resolved = await resolveSelection(supabase, state, userId, blogId);
  if (resolved instanceof NextResponse) return resolved;
  const { blog, accessToken, selection } = resolved;
  const consumed = await consumeBloggerPendingState(supabase, state, userId);
  if (!consumed) return selectionExpired();
  const accountName = blog.name;
  const tokenExpiresAt = tokenExpiresAtOf(selection.tokens);
  const record = await upsertSocialAccount(supabase, {
    userId,
    provider: 'blogger',
    providerAccountId: blog.id,
    accountName,
    accountMetadata: accountMetadataOf(blog, new Date().toISOString()),
    tokens: socialTokensOf(accessToken, selection.tokens, tokenExpiresAt),
    tokenExpiresAt,
  });
  reportProfileFetched('blogger', 'connect', {
    accountName,
    pictureUrl: blog.avatarUrl,
  });
  return NextResponse.json({
    success: true,
    account: {
      provider: 'blogger',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      blogUrl: blog.url,
      customDomain: blog.customDomain,
      ...(blog.avatarUrl === null ? {} : { profilePictureUrl: blog.avatarUrl }),
      connectedAt: Date.now(),
      lastUsed: Date.now(),
    },
  });
}

async function postHandler(request: NextRequest) {
  const limited = await applyRateLimit(request, RATE_LIMITS.bloggerSelect);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const input = await parsedSelection(request);
  if (input instanceof NextResponse) return input;

  try {
    const supabase = createSupabaseServiceClient();
    return await connectSelectedBlog(supabase, auth.userId, input.state, input.blogId);
  } catch (error) {
    logger.error('[blogger-connect/select] failed', error);
    await reportConnectFailure(error, auth.userId);
    return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
