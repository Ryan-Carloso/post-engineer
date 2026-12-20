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
import { consumeTumblrPendingState, readTumblrPendingSelection } from '@/lib/tumblr-pending';
import { fetchTumblrBlogInfo } from '@/lib/tumblr';
import { upsertSocialAccount } from '@/lib/social-accounts';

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

async function postHandler(request: NextRequest) {
  const limited = await applyRateLimit(request, RATE_LIMITS.tumblrSelect);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const parsed = selectSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const firstPath = issue === undefined ? undefined : issue.path[0];
    const field = firstPath === undefined ? 'body' : String(firstPath);
    return apiErrorResponse(400, errorMessage(ERROR_CODES.VALIDATION_FAILED), {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field,
    });
  }
  const { state, blogIdentifier } = parsed.data;

  try {
    const supabase = createSupabaseServiceClient();
    const selection = await readTumblrPendingSelection(supabase, state, auth.userId);
    if (selection === null) {
      return apiErrorResponse(410, errorMessage(ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED), {
        route: ROUTE,
        code: ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED,
      });
    }
    const selected = selection.blogs.find((blog) => blog.identifier === blogIdentifier);
    if (selected === undefined) {
      return apiErrorResponse(404, errorMessage(ERROR_CODES.TUMBLR_BLOG_NOT_AVAILABLE), {
        route: ROUTE,
        code: ERROR_CODES.TUMBLR_BLOG_NOT_AVAILABLE,
      });
    }

    const accessToken = selection.tokens.access_token;
    if (typeof accessToken !== 'string' || accessToken === '') {
      return apiErrorResponse(410, errorMessage(ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED), {
        route: ROUTE,
        code: ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED,
      });
    }

    let blog;
    try {
      blog = await fetchTumblrBlogInfo(selected.identifier, accessToken);
    } catch (error) {
      logger.warn('[tumblr-connect/select] blog validation failed', { error: error instanceof Error ? error.message : 'unknown' });
      await reportProfileFetchFailed('tumblr', 'connect', error, auth.userId);
      return apiErrorResponse(502, errorMessage(ERROR_CODES.TUMBLR_BLOG_CONNECT_FAILED), {
        route: ROUTE,
        code: ERROR_CODES.TUMBLR_BLOG_CONNECT_FAILED,
      });
    }

    const consumed = await consumeTumblrPendingState(supabase, state, auth.userId);
    if (!consumed) {
      return apiErrorResponse(410, errorMessage(ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED), {
        route: ROUTE,
        code: ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED,
      });
    }

    const providerAccountId = blog.uuid !== undefined && blog.uuid !== '' ? blog.uuid : blog.name;
    const accountName = blog.title !== null && blog.title.trim() !== '' ? blog.title : blog.name;
    const tokenExpiresAt =
      typeof selection.tokens.expiry_date === 'number' && Number.isFinite(selection.tokens.expiry_date)
        ? new Date(selection.tokens.expiry_date)
        : null;
    const record = await upsertSocialAccount(supabase, {
      userId: auth.userId,
      provider: 'tumblr',
      providerAccountId,
      accountName,
      accountMetadata: {
        blogIdentifier: blog.identifier,
        blogName: blog.name,
        blogTitle: blog.title,
        ...(blog.avatarUrl === null ? {} : { profilePictureUrl: blog.avatarUrl }),
        profileSyncedAt: new Date().toISOString(),
      },
      tokens: {
        access_token: accessToken,
        ...(typeof selection.tokens.refresh_token === 'string' && selection.tokens.refresh_token !== ''
          ? { refresh_token: selection.tokens.refresh_token }
          : {}),
        token_type: typeof selection.tokens.token_type === 'string' ? selection.tokens.token_type : 'bearer',
        ...(tokenExpiresAt === null ? {} : { expiry_date: tokenExpiresAt.getTime() }),
      },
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
  } catch (error) {
    logger.error('[tumblr-connect/select] failed', error);
    return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
