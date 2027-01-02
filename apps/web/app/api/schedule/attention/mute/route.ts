import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { MUTABLE_ATTENTION_CODES } from '@/lib/attention-mutes';
import { SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { readRequestJson } from '@/lib/request-body';

const ROUTE = 'POST /api/schedule/attention/mute';

const MuteBodySchema = z.object({
  provider: z.enum(SOCIAL_PROVIDERS),
  accountId: z.string().min(1).max(256),
  code: z.enum(MUTABLE_ATTENTION_CODES),
  muted: z.boolean(),
}).strict();

function storageError(logMessage: string, cause: unknown, userId: string): NextResponse {
  return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
    route: ROUTE,
    code: ERROR_CODES.INTERNAL_ERROR,
    logMessage,
    cause,
    metadata: { user_id: userId },
  });
}

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireWebSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.attentionMute, auth.userId);
  if (limited) return limited;

  const read = await readRequestJson(request, ROUTE);
  if (!read.ok) return read.response;
  const rawBody = read.value;
  const parsed = MuteBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.join('.');
    return apiErrorResponse(400, 'A network, an account, a failure code that clears on its own and the muted state are required.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: path === undefined || path === '' ? 'body' : path,
    });
  }
  const { provider, accountId, code, muted } = parsed.data;
  const supabase = createSupabaseServiceClient();

  if (!muted) {
    const { error } = await supabase
      .from('attention_mutes')
      .delete()
      .eq('user_id', auth.userId)
      .eq('provider', provider)
      .eq('account_id', accountId)
      .eq('code', code);
    if (error) return storageError('attention unmute failed', error, auth.userId);
    return NextResponse.json({ success: true });
  }

  const { data: accounts, error: accountError } = await supabase
    .from('social_accounts')
    .select('id')
    .eq('user_id', auth.userId)
    .eq('provider', provider)
    .eq('provider_account_id', accountId)
    .limit(1);
  if (accountError) return storageError('attention mute account lookup failed', accountError, auth.userId);
  if (accounts.length === 0) return apiErrorResponse(404, 'Account not found.', { route: ROUTE });

  const { error } = await supabase
    .from('attention_mutes')
    .upsert(
      { user_id: auth.userId, provider, account_id: accountId, code },
      { onConflict: 'user_id,provider,account_id,code', ignoreDuplicates: true },
    );
  if (error) return storageError('attention mute failed', error, auth.userId);
  return NextResponse.json({ success: true });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
