import 'server-only';

import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit } from '@/lib/rate-limit';
import { ERROR_CODES, errorMessage, type ErrorCode } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';

export interface BlogSelectionBlogsConfig<Blog> {
  route: string;
  rateLimit: Parameters<typeof applyRateLimit>[1];
  expiredCode: ErrorCode;
  logTag: string;
  readBlogs: (supabase: SupabaseClient<Database>, state: string, userId: string) => Promise<Blog[] | null>;
  mapBlog: (blog: Blog) => Record<string, unknown>;
}

export function createBlogSelectionBlogsGet<Blog>(config: BlogSelectionBlogsConfig<Blog>) {
  async function getHandler(request: NextRequest) {
    const limited = await applyRateLimit(request, config.rateLimit);
    if (limited) return limited;

    const { auth, error: authError } = await requireSupabaseSession(request);
    if (authError || !auth) return authError;

    const state = new URL(request.url).searchParams.get('state');
    if (state === null || state.trim() === '') {
      return apiErrorResponse(400, errorMessage(ERROR_CODES.VALIDATION_FAILED), {
        route: config.route,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'state',
      });
    }

    try {
      const blogs = await config.readBlogs(createSupabaseServiceClient(), state, auth.userId);
      if (blogs === null) {
        return apiErrorResponse(410, errorMessage(config.expiredCode), {
          route: config.route,
          code: config.expiredCode,
        });
      }
      return NextResponse.json({
        success: true,
        blogs: blogs.map(config.mapBlog),
      });
    } catch (error) {
      logger.error(config.logTag, error);
      return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
        route: config.route,
        code: ERROR_CODES.INTERNAL_ERROR,
      });
    }
  }

  return withApiErrorReporting(config.route, getHandler, { getUserId: resolveReportingUserId });
}

export function blogSelectionError(route: string, status: number, code: ErrorCode): NextResponse {
  return apiErrorResponse(status, errorMessage(code), {
    route,
    code,
  });
}

export async function parseBlogSelectionBody<T>(
  request: NextRequest,
  route: string,
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: { path: unknown[] }[] } } },
  readBody: (request: NextRequest) => Promise<unknown>,
): Promise<T | NextResponse> {
  const parsed = schema.safeParse(await readBody(request));
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const firstPath = issue === undefined ? undefined : issue.path[0];
  const field = firstPath === undefined ? 'body' : String(firstPath);
  return apiErrorResponse(400, errorMessage(ERROR_CODES.VALIDATION_FAILED), {
    route,
    code: ERROR_CODES.VALIDATION_FAILED,
    field,
  });
}
