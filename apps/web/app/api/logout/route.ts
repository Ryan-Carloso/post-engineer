import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { apiErrorResponse } from '@/lib/api-error';

async function postHandler() {
  const logId = logger.generateLogId();

  try {
    const supabase = await createSupabaseServerClient();

    const {
      data: { user },
      error: sessionError,
    } = await supabase.auth.getUser();

    if (sessionError || !user) {
      return apiErrorResponse(401, 'Authentication required.', { route: 'POST /api/logout' });
    }

    const { error } = await supabase.auth.signOut({ scope: 'local' });

    if (error) {
      logger.error('Logout failed during sign-out', new Error(error.message), {
        logId,
        endpoint: '/api/logout',
        error: error.message,
      });

      return apiErrorResponse(500, 'Failed to sign out.', {
        route: 'POST /api/logout',
        code: 'INTERNAL_ERROR',
      });
    }

    logger.info('Logout — Supabase session ended successfully', {
      logId,
      endpoint: '/api/logout',
    });

    return NextResponse.json({
      success: true,
      message: 'Logout successful. Your session has been ended.',
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown logout error';

    logger.error('Logout failed with an unexpected error', new Error(errorMessage), {
      logId,
      endpoint: '/api/logout',
      error: errorMessage,
    });

    return apiErrorResponse(500, 'An unexpected error occurred.', {
      route: 'POST /api/logout',
      code: 'INTERNAL_ERROR',
    });
  }
}

export const POST = withApiErrorReporting('POST /api/logout', postHandler, { getUserId: resolveReportingUserId });
