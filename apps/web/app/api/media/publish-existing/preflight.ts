import { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { ValidationError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { requirePinterestBoard } from '@/lib/pinterest-default-board';
import { releaseAsapLedger, type AsapLedger } from './asap';
import type { PublishExistingContext } from './context';
import { checkWordpressMediaConstraints } from './wordpress-constraints';

const ROUTE = 'POST /api/media/publish-existing';

export async function withPinterestBoard(
  supabase: PublishExistingContext['supabase'],
  userId: string,
  input: PublishExistingContext['input'],
  accountIds: PublishExistingContext['accountIds'],
): Promise<PublishExistingContext['input'] | NextResponse> {
  if (!input.publishing.providers.includes('pinterest')) return input;
  try {
    const pinterestBoardId = await requirePinterestBoard(
      supabase,
      userId,
      accountIds.pinterest,
      input.publishing.pinterestBoardId,
      'publishing.pinterestBoardId',
    );
    return { ...input, publishing: { ...input.publishing, pinterestBoardId } };
  } catch (error) {
    if (error instanceof ValidationError) {
      return apiErrorResponse(400, error.message, { route: ROUTE, code: ERROR_CODES.VALIDATION_FAILED, field: error.field });
    }
    logger.error('[publish-existing] pinterest default board lookup failed', error, { user_id: userId });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
}

export async function wordpressConstraintFailure(
  supabase: PublishExistingContext['supabase'],
  userId: string,
  input: PublishExistingContext['input'],
  accountIds: PublishExistingContext['accountIds'],
  verified: Pick<PublishExistingContext, 'uploadRow' | 'image'>,
  ledger: AsapLedger | null,
): Promise<NextResponse | null> {
  if (!input.publishing.providers.includes('wordpress')) return null;
  return checkWordpressMediaConstraints(supabase, userId, accountIds.wordpress, verified.uploadRow, verified.image, ledger);
}

export async function resolvePublishAiLabel(
  supabase: PublishExistingContext['supabase'],
  input: PublishExistingContext['input'],
  personaId: string,
  userId: string,
  ledger: AsapLedger | null,
): Promise<{ ok: true; aiLabel: boolean } | { ok: false; response: NextResponse }> {
  if (input.publishing.mode !== 'asap') return { ok: true, aiLabel: false };
  const { data: personaRow, error: personaError } = await supabase
    .from('personas')
    .select('ai_label')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (personaError) {
    if (ledger !== null) await releaseAsapLedger(ledger, personaError);
    logger.error('[publish-existing] persona ai_label lookup failed', personaError, { user_id: userId });
    return {
      ok: false,
      response: apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
        route: ROUTE,
        code: ERROR_CODES.INTERNAL_ERROR,
      }),
    };
  }
  return { ok: true, aiLabel: personaRow?.ai_label === true };
}
