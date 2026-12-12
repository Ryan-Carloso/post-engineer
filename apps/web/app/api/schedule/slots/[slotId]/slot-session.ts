import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, type RateLimitProfile } from '@/lib/rate-limit';
import { resolveSlotUuid } from '@/lib/schedule-slot-id';
import type { SlotRouteContext } from './owned-slot';

export type SlotSession = {
  auth: NonNullable<Awaited<ReturnType<typeof requireSupabaseSession>>['auth']>;
  supabase: ReturnType<typeof createSupabaseServiceClient> | Awaited<ReturnType<typeof createSupabaseServerClient>>;
  slotId: string;
};

export async function openSlotRequest(
  request: Request,
  context: SlotRouteContext,
  profile: RateLimitProfile,
  route: string,
): Promise<SlotSession | { error: NextResponse }> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return { error: authError };
  const limited = await applyRateLimit(request, profile, auth.userId);
  if (limited) return { error: limited };
  const supabase =
    auth.isApiKey === true || auth.isOAuth === true
      ? createSupabaseServiceClient()
      : await createSupabaseServerClient();
  const slotId = resolveSlotUuid((await context.params).slotId);
  if (slotId === null) {
    return { error: apiErrorResponse(404, 'Slot not found.', { route }) };
  }
  return { auth, supabase, slotId };
}
