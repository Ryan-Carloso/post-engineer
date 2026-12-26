import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { attachCreationTotal } from '@/lib/creation-totals';
import { readySlotRows, rollbackSlotInsert } from './slot-media';
import type { PublishExistingContext } from './context';
import { insertScheduleRow } from './schedule-row';
import { loadReplaySlots } from './replay';
import { warningsField } from './warnings-field';
import { publishExistingContextFailureWithAccounts } from './plan-validation';
import type { NearDuplicateCopyWarning } from '@/lib/contracts/schedule-warnings';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { seedNativeSlot } from '@/lib/native/seed-wiring';
import { trackApiEvent } from '@/lib/analytics';

function queuedResponse(
  slot: { id: string; slotAt: string; status: string },
  replayed: boolean,
  copyWarning: NearDuplicateCopyWarning | null = null,
): NextResponse {
  return NextResponse.json({
    success: true,
    mode: 'asap',
    status: 'queued',
    ...(replayed ? { replayed: true } : {}),
    slot: { id: slot.id, slotAt: slot.slotAt, status: slot.status },
    ...warningsField(copyWarning),
  });
}

export async function replayAsapQueue(
  supabase: SupabaseClient,
  scheduleId: string,
  userId: string,
  route: string,
  copyWarning: NearDuplicateCopyWarning | null = null,
): Promise<NextResponse | null> {
  const loaded = await loadReplaySlots(supabase, scheduleId, userId, route, 'id, slot_at, status');
  if (loaded === null) return null;
  if ('error' in loaded) return loaded.error;
  const first = loaded.rows[0] as { id: unknown; slot_at: unknown; status: unknown };
  return queuedResponse(
    { id: String(first.id), slotAt: String(first.slot_at), status: String(first.status) },
    true,
    copyWarning,
  );
}

export async function scheduleAsapQueue(ctx: PublishExistingContext, scheduleId: string): Promise<NextResponse> {
  const planFailure = await publishExistingContextFailureWithAccounts(ctx.supabase, ctx);
  if (planFailure !== null) return planFailure;
  const { supabase, userId, input } = ctx;
  const slotAtISO = new Date().toISOString();
  const slotTime = slotAtISO.slice(11, 16);

  const staged = await insertScheduleRow(
    ctx,
    scheduleId,
    { times: [slotTime], timezone: 'UTC', publishMode: 'asap' },
    () => replayAsapQueue(supabase, scheduleId, userId, ctx.route, ctx.copyWarning),
  );
  if ('error' in staged) return staged.error;
  const media = staged.media;

  const rows = readySlotRows(ctx, scheduleId, [{ slotAtISO, dayIndex: 0, timeIndex: 0 }], media);
  const { data: inserted, error: slotsError } = await supabase
    .from('scheduled_posts')
    .insert(rows)
    .select('id, slot_at, title');
  if (slotsError || inserted === null) {
    return rollbackSlotInsert(ctx, slotsError, media, scheduleId);
  }
  const first = (inserted as Array<Record<string, unknown>>)[0];
  const slotId = String(first?.id ?? '');
  await seedNativeSlot(slotId);
  await syncSlotDispatch(slotId);
  trackApiEvent('publish_existing_queued', { user_id: userId, mediaKind: input.media.kind, providers: input.publishing.providers });
  const response = queuedResponse(
    { id: slotId, slotAt: String(first?.slot_at ?? slotAtISO), status: 'ready' },
    false,
    ctx.copyWarning,
  );
  await attachCreationTotal(response, supabase, 'scheduled_posts', 'posts_total', userId, inserted.length);
  return response;
}
