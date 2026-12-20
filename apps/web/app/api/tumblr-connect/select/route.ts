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
import {
  claimTumblrPendingState,
  readTumblrPendingSelection,
  restoreTumblrPendingState,
  type TumblrPendingSelection,
  type TumblrPendingStateRow,
} from '@/lib/tumblr-pending';
import { fetchTumblrBlogInfo, type TumblrBlog } from '@/lib/tumblr';
import { normalizeTumblrBlogName } from '@/lib/tumblr-blog-name';
import { isServerMisconfig } from '@/lib/account-break';
import { TumblrError } from '@/lib/errors';
import { upsertSocialAccount, type SocialTokenPayload } from '@/lib/social-accounts';

const ROUTE = 'POST /api/tumblr-connect/select';

const selectSchema = z
  .object({
    state: z.string().trim().min(1),
    blogIdentifier: z.string().trim().min(1),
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
  return apiErrorResponse(410, errorMessage(ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED), {
    route: ROUTE,
    code: ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED,
  });
}

function blogNotAvailable(): NextResponse {
  return apiErrorResponse(404, errorMessage(ERROR_CODES.TUMBLR_BLOG_NOT_AVAILABLE), {
    route: ROUTE,
    code: ERROR_CODES.TUMBLR_BLOG_NOT_AVAILABLE,
  });
}

async function parsedSelection(request: NextRequest): Promise<{ state: string; blogIdentifier: string } | NextResponse> {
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
  selection: TumblrPendingSelection;
  accessToken: string;
  blog: TumblrBlog;
}

async function reportConnectFailure(error: unknown, userId: string): Promise<void> {
  if (isServerMisconfig(error)) return;
  await reportProfileFetchFailed('tumblr', 'connect', error, userId);
}

function verifiedBlogOf(blog: TumblrBlog): TumblrBlog | null {
  const name = normalizeTumblrBlogName(blog.name);
  const identifier = blog.identifier.trim();
  if (name === null || identifier === '') return null;
  return { ...blog, identifier, name };
}

async function resolveSelection(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  state: string,
  userId: string,
  blogIdentifier: string,
): Promise<ResolvedSelection | NextResponse> {
  const selection = await readTumblrPendingSelection(supabase, state, userId);
  if (selection === null) return selectionExpired();
  const selected = selection.blogs.find((blog) => blog.identifier === blogIdentifier);
  if (selected === undefined) return blogNotAvailable();
  if (normalizeTumblrBlogName(selected.name) === null) return blogNotAvailable();
  const accessToken = selection.tokens.access_token;
  if (typeof accessToken !== 'string' || accessToken === '') return selectionExpired();
  try {
    const blog = verifiedBlogOf(await fetchTumblrBlogInfo(selected.identifier, accessToken));
    if (blog === null) {
      throw new TumblrError('api_error', 'Tumblr did not return a valid blog name for the selected blog.', 502);
    }
    return { selection, accessToken, blog };
  } catch (error) {
    logger.warn('[tumblr-connect/select] blog validation failed', { error: error instanceof Error ? error.message : 'unknown' });
    await reportConnectFailure(error, userId);
    return apiErrorResponse(502, errorMessage(ERROR_CODES.TUMBLR_BLOG_CONNECT_FAILED), {
      route: ROUTE,
      code: ERROR_CODES.TUMBLR_BLOG_CONNECT_FAILED,
    });
  }
}

function providerAccountIdOf(blog: TumblrBlog): string {
  return blog.uuid !== undefined && blog.uuid.trim() !== '' ? blog.uuid.trim() : blog.name;
}

function accountNameOf(blog: TumblrBlog): string {
  return blog.title !== null && blog.title.trim() !== '' ? blog.title : blog.name;
}

function tokenExpiresAtOf(tokens: SocialTokenPayload): Date | null {
  return typeof tokens.expiry_date === 'number' && Number.isFinite(tokens.expiry_date)
    ? new Date(tokens.expiry_date)
    : null;
}

function accountMetadataOf(blog: TumblrBlog, profileSyncedAt: string): Record<string, unknown> {
  return {
    blogIdentifier: blog.identifier,
    blogName: blog.name,
    blogTitle: blog.title,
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
    token_type: typeof stored.token_type === 'string' ? stored.token_type : 'bearer',
    ...(expiresAt === null ? {} : { expiry_date: expiresAt.getTime() }),
  };
}

async function upsertClaimedAccount(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  claimed: TumblrPendingStateRow,
  input: Parameters<typeof upsertSocialAccount>[1],
): ReturnType<typeof upsertSocialAccount> {
  try {
    return await upsertSocialAccount(supabase, input);
  } catch (error) {
    try {
      await restoreTumblrPendingState(supabase, claimed);
    } catch (restoreError) {
      logger.warn('[tumblr-connect/select] pending selection restore failed', {
        error: restoreError instanceof Error ? restoreError.message : 'unknown',
      });
    }
    throw error;
  }
}

async function connectSelectedBlog(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  state: string,
  blogIdentifier: string,
): Promise<NextResponse> {
  const resolved = await resolveSelection(supabase, state, userId, blogIdentifier);
  if (resolved instanceof NextResponse) return resolved;
  const { blog, accessToken, selection } = resolved;
  const claimed = await claimTumblrPendingState(supabase, state, userId);
  if (claimed === null) return selectionExpired();
  const accountName = accountNameOf(blog);
  const tokenExpiresAt = tokenExpiresAtOf(selection.tokens);
  const record = await upsertClaimedAccount(supabase, claimed, {
    userId,
    provider: 'tumblr',
    providerAccountId: providerAccountIdOf(blog),
    accountName,
    accountMetadata: accountMetadataOf(blog, new Date().toISOString()),
    tokens: socialTokensOf(accessToken, selection.tokens, tokenExpiresAt),
    tokenExpiresAt,
  });
  reportProfileFetched('tumblr', 'connect', {
    accountName,
    pictureUrl: blog.avatarUrl,
  });
  return NextResponse.json({
    success: true,
    account: {
      provider: 'tumblr',
      recordId: record.id,
      providerAccountId: record.providerAccountId,
      accountName: record.accountName,
      blogIdentifier: blog.identifier,
      blogName: blog.name,
      blogTitle: blog.title,
      ...(blog.avatarUrl === null ? {} : { profilePictureUrl: blog.avatarUrl }),
      connectedAt: Date.now(),
      lastUsed: Date.now(),
    },
  });
}

async function postHandler(request: NextRequest) {
  const limited = await applyRateLimit(request, RATE_LIMITS.tumblrSelect);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const input = await parsedSelection(request);
  if (input instanceof NextResponse) return input;

  try {
    const supabase = createSupabaseServiceClient();
    return await connectSelectedBlog(supabase, auth.userId, input.state, input.blogIdentifier);
  } catch (error) {
    logger.error('[tumblr-connect/select] failed', error);
    await reportConnectFailure(error, auth.userId);
    return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
