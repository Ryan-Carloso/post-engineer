import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import { attachCreationTotal } from '@/lib/creation-totals';
import { rollbackSlotInsert, slotMediaColumns } from './slot-media';
import type { PublishExistingContext } from './context';
import { buildSlotRows } from './slot-rows';
import { insertScheduleRow } from './schedule-row';
import { loadReplaySlots } from './replay';
import { warningsField } from './warnings-field';
import { publishExistingContextFailure } from './plan-validation';
import type { NearDuplicateCopyWarning } from '@/lib/contracts/schedule-warnings';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { seedNativeSlot } from '@/lib/native/seed-wiring';
import { trackApiEvent } from '@/lib/analytics';
import { notifyApprovalWaiting } from '@/lib/publisher/owner-mail';
import { runAfterResponse } from '@/lib/after-response';

export type AsapSlotKind = 'hold' | 'queue';

function holdResponse(
  slot: { id: string; slotAt: string; status: string },
  replayed: boolean,
  copyWarning: NearDuplicateCopyWarning | null = null,
  kind: AsapSlotKind = 'hold',
): NextResponse {
  const queued = kind === 'queue' && slot.status !== 'awaiting_approval';
  return NextResponse.json({
    success: true,
    mode: 'asap',
    ...(queued ? { status: 'queued' } : {}),
    approvalRequired: slot.status === 'awaiting_approval',
    ...(replayed ? { replayed: true } : {}),
    slot: { id: slot.id, slotAt: slot.slotAt, status: slot.status },
    ...warningsField(copyWarning),
  });
}

export async function replayAsapHold(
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
  const status = typeof first.status === 'string' ? first.status : 'awaiting_approval';
  return holdResponse(
    {
      id: String(first.id),
      slotAt: String(first.slot_at),
      status,
    },
    true,
    copyWarning,
    status === 'awaiting_approval' ? 'hold' : 'queue',
  );
}

export async function scheduleAsapHold(ctx: PublishExistingContext, scheduleId: string, kind: AsapSlotKind = 'hold'): Promise<NextResponse> {
  const planFailure = publishExistingContextFailure(ctx);
  if (planFailure !== null) return planFailure;
  const { supabase, userId, input } = ctx;
  const slotAtISO = new Date().toISOString();
  const slotTime = slotAtISO.slice(11, 16);

  const staged = await insertScheduleRow(
    ctx,
    scheduleId,
    { times: [slotTime], timezone: 'UTC', publishMode: 'asap' },
    () => replayAsapHold(supabase, scheduleId, userId, ctx.route, ctx.copyWarning),
  );
  if ('error' in staged) return staged.error;
  const media = staged.media;

  const rows = buildSlotRows({
    slots: [{ slotAtISO, dayIndex: 0, timeIndex: 0 }],
    title: input.title,
    description: input.description,
    scheduleId,
    userId,
    promptVersionId: input.promptVersionId,
    firstComment: input.firstComment,
    youtubeTags: input.tags,
    youtubePrivacy: input.privacyStatus,
    thumbnailUploadId: input.thumbnailUploadId,
    scriptId: input.scriptId,
  }).map((row) => ({
    ...row,
    status: kind === 'hold' ? 'awaiting_approval' : 'ready',
    ...slotMediaColumns(media),
  }));
  const { data: inserted, error: slotsError } = await supabase
    .from('scheduled_posts')
    .insert(rows)
    .select('id, slot_at, title');
  if (slotsError || inserted === null) {
    return rollbackSlotInsert(ctx, slotsError, media, scheduleId);
  }
  const first = (inserted as Array<Record<string, unknown>>)[0];
  const slotId = String(first?.id ?? '');
  if (kind === 'queue') await seedNativeSlot(slotId);
  await syncSlotDispatch(slotId);
  if (kind === 'queue') {
    trackApiEvent('publish_existing_queued', { userId, mediaKind: input.media.kind, providers: input.publishing.providers });
  }
  if (kind === 'hold') {
    await runAfterResponse('approval waiting mail', () =>
      notifyApprovalWaiting({
        userId,
        slotId,
        title: input.title,
        persona: null,
        slotAt: String(first?.slot_at ?? slotAtISO),
      }),
    );
  }
  const response = holdResponse(
    {
      id: slotId,
      slotAt: String(first?.slot_at ?? slotAtISO),
      status: kind === 'hold' ? 'awaiting_approval' : 'ready',
    },
    false,
    ctx.copyWarning,
    kind,
  );
  await attachCreationTotal(response, supabase, 'scheduled_posts', 'posts_total', userId, inserted.length);
  return response;
}
