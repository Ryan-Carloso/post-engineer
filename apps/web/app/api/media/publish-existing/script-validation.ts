import type { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { VIDEO_SCRIPT_IN_PRODUCTION } from '@/lib/contracts/video-script-lifecycle';

export async function validatePublishScript(
  supabase: SupabaseClient,
  userId: string,
  scriptId: string,
  personaId: string | null,
  route: string,
): Promise<NextResponse | null> {
  const { data, error } = await supabase
    .from('video_scripts')
    .select('id, user_id, persona_id, status')
    .eq('id', scriptId)
    .maybeSingle();
  if (error) {
    logger.error('[publish-existing] script lookup failed', error, { userId, scriptId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
  const row = data as { user_id: string; persona_id: string; status: string } | null;
  if (row === null || row.user_id !== userId) {
    return apiErrorResponse(404, formatErrorMessage(ERROR_CODES.SCRIPT_NOT_FOUND), {
      route,
      code: ERROR_CODES.SCRIPT_NOT_FOUND,
      field: 'scriptId',
    });
  }
  if (personaId === null || row.persona_id !== personaId) {
    return apiErrorResponse(400, 'scriptId belongs to another persona: pass the personaId of the script.', {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'scriptId',
    });
  }
  if (row.status !== VIDEO_SCRIPT_IN_PRODUCTION) {
    return apiErrorResponse(409, formatErrorMessage(ERROR_CODES.SCRIPT_STATE_CONFLICT), {
      route,
      code: ERROR_CODES.SCRIPT_STATE_CONFLICT,
      field: 'scriptId',
    });
  }
  return null;
}
