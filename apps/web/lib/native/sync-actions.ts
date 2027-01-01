import 'server-only';

import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { logger } from '@/lib/logger';
import { checkNativeRemoval } from '@/lib/native/removal-check';
import type { NativeRefusal } from '@/lib/native/sync-messages';
import {
  cancelNativeAccount,
  cancelNativeForSlot,
  cancellableNativeOutcomes,
  clearNativeForReupload,
  resyncNativeAccount,
  syncNativeEdit,
  type NativeOutcome,
  type NativeSyncDeps,
  type NativeSyncEdit,
  type NativeSyncSlot,
} from '@/lib/native/sync';
import {
  loadLiveNativeSlotIds,
  loadNativeSyncSlot,
  loadNativeSyncSlotsOfAccount,
  loadNativeSyncSlotsOfSchedule,
  loadNativeSyncSlotsOfUser,
  nativeSyncDeps,
  type NativeUserSlot,
} from '@/lib/native/sync-store';
import type { NativeNetwork } from '@/lib/native/types';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

export interface NativeEditRequest {
  slotAt?: string;
  title?: string;
  description?: string;
  thumbnail?: YoutubeThumbnail;
}

function nativeEditOf(request: NativeEditRequest): NativeSyncEdit {
  return {
    ...(request.slotAt === undefined ? {} : { slotAt: request.slotAt }),
    ...(request.title === undefined ? {} : { title: request.title }),
    ...(request.description === undefined ? {} : { description: request.description }),
    ...(request.thumbnail === undefined ? {} : { thumbnail: request.thumbnail }),
  };
}

function editsSomething(edit: NativeSyncEdit): boolean {
  return (
    edit.slotAt !== undefined ||
    edit.title !== undefined ||
    edit.description !== undefined ||
    edit.thumbnail !== undefined
  );
}

export function nativeRefusalResponse(route: string, refusal: NativeRefusal): NextResponse {
  return apiErrorResponse(refusal.status, refusal.message, { route, code: refusal.code });
}

async function dispatchAfterSync(slotId: string): Promise<void> {
  await syncSlotDispatch(slotId);
}

export async function syncNativeOnEdit(
  route: string,
  slotId: string,
  userId: string,
  request: NativeEditRequest,
): Promise<NextResponse | null> {
  const edit = nativeEditOf(request);
  if (!editsSomething(edit)) return null;
  const slot = await loadNativeSyncSlot(createSupabaseServiceClient(), slotId, userId);
  if (slot === null) return null;
  const result = await syncNativeEdit({ slot, edit }, nativeSyncDeps());
  if (!result.ok) return nativeRefusalResponse(route, result.refusal);
  await dispatchAfterSync(slotId);
  return null;
}

export async function cancelNativeOnSlot(
  route: string,
  slotId: string,
  userId: string,
): Promise<NextResponse | null> {
  const slot = await loadNativeSyncSlot(createSupabaseServiceClient(), slotId, userId);
  if (slot === null) return null;
  const result = await cancelNativeForSlot({ slot }, nativeSyncDeps());
  if (!result.ok) return nativeRefusalResponse(route, result.refusal);
  await dispatchAfterSync(slotId);
  return null;
}

export async function cancelNativeOnSchedule(
  route: string,
  scheduleId: string,
  userId: string,
): Promise<NextResponse | null> {
  const slots = await loadNativeSyncSlotsOfSchedule(createSupabaseServiceClient(), scheduleId, userId);
  return cancelAll(route, slots);
}

export async function cancelNativeOnSchedules(
  route: string,
  scheduleIds: readonly string[],
  userId: string,
): Promise<NextResponse | null> {
  const slotIds = await loadLiveNativeSlotIds(createSupabaseServiceClient(), scheduleIds, userId);
  for (const slotId of slotIds) {
    const failure = await cancelNativeOnSlot(route, slotId, userId);
    if (failure !== null) return failure;
  }
  return null;
}

async function cancelAll(route: string, slots: readonly NativeSyncSlot[]): Promise<NextResponse | null> {
  const deps = nativeSyncDeps();
  for (const slot of slots) {
    const result = await cancelNativeForSlot({ slot }, deps);
    if (!result.ok) return nativeRefusalResponse(route, result.refusal);
    await dispatchAfterSync(slot.id);
  }
  return null;
}

async function cancelUpcoming(item: NativeUserSlot, refused: Map<string, string[]>, deps: NativeSyncDeps): Promise<void> {
  const { slot, unreadable } = item;
  const refuse = (key: string, network: NativeNetwork) => refused.set(`${slot.id}:${key}`, [PROVIDER_LABELS[network]]);
  unreadable.forEach((network) => refuse(network, network));
  const removable: NativeOutcome[] = [];
  for (const outcome of cancellableNativeOutcomes(slot)) {
    if (refused.has(`${slot.id}:${outcome.native.remoteId}`)) continue;
    const check = await checkNativeRemoval(outcome, slot, deps);
    if (check === 'remove' && unreadable.length === 0) removable.push(outcome);
    else if (check !== 'published') refuse(outcome.native.remoteId, outcome.native.network);
  }
  if (removable.length === 0) return;
  await cancelNativeForSlot({ slot, only: removable }, deps);
  for (const { native } of removable) if (native.status !== 'cancelled') refuse(native.remoteId, native.network);
  await dispatchAfterSync(slot.id);
}

export async function cancelNativeOfUser(
  userId: string,
  refused: Map<string, string[]>,
  checkTime: () => void,
): Promise<void> {
  const supabase = createSupabaseServiceClient();
  const deps = nativeSyncDeps();
  let afterId: string | null = null;
  for (;;) {
    const page: NativeUserSlot[] = await loadNativeSyncSlotsOfUser(supabase, userId, afterId);
    if (page.length === 0) return;
    for (const item of page) {
      afterId = item.slot.id;
      if (cancellableNativeOutcomes(item.slot).length === 0 && item.unreadable.length === 0) continue;
      checkTime();
      await cancelUpcoming(item, refused, deps);
    }
  }
}

export async function clearNativeOnReupload(
  route: string,
  slotId: string,
  userId: string,
): Promise<NextResponse | null> {
  const slot = await loadNativeSyncSlot(createSupabaseServiceClient(), slotId, userId);
  if (slot === null) return null;
  const result = await clearNativeForReupload({ slot }, nativeSyncDeps());
  if (!result.ok) return nativeRefusalResponse(route, result.refusal);
  await dispatchAfterSync(slotId);
  return null;
}

export async function resyncNativeOnSlot(
  route: string,
  slotId: string,
  userId: string,
  target: { provider: NativeNetwork; accountId: string },
): Promise<NextResponse | null> {
  const slot = await loadNativeSyncSlot(createSupabaseServiceClient(), slotId, userId);
  if (slot === null) return apiErrorResponse(404, 'Slot not found.', { route });
  const result = await resyncNativeAccount({ slot, ...target }, nativeSyncDeps());
  if (!result.ok) return nativeRefusalResponse(route, result.refusal);
  await dispatchAfterSync(slotId);
  return null;
}

interface AccountDisconnectCancel {
  refusal: NextResponse | null;
  stillScheduled: string[];
}

function postsRemainResponse(route: string, provider: NativeNetwork, stillScheduled: readonly string[]): NextResponse {
  const message = formatErrorMessage(ERROR_CODES.NATIVE_POSTS_REMAIN, {
    network: PROVIDER_LABELS[provider],
    count: stillScheduled.length,
  });
  return apiErrorResponse(409, message, {
    route,
    code: ERROR_CODES.NATIVE_POSTS_REMAIN,
    field: 'providerAccountId',
    extra: { stillScheduled },
  });
}

export async function cancelNativeOnAccountDisconnect(
  route: string,
  userId: string,
  provider: NativeNetwork,
  accountId: string,
): Promise<AccountDisconnectCancel> {
  const slots = await loadNativeSyncSlotsOfAccount(createSupabaseServiceClient(), userId, provider, accountId);
  const deps = nativeSyncDeps();
  const stillScheduled: string[] = [];
  let canRetry = false;
  for (const slot of slots) {
    const result = await cancelNativeAccount({ slot, provider, accountId }, deps);
    if (!result.ok) {
      stillScheduled.push(slot.id);
      canRetry ||= result.canRetry;
      logger.warn('[native] a scheduled item stayed on the network when the account was to be disconnected', {
        route,
        slotId: slot.id,
        provider,
        account_id: accountId,
        reason: result.refusal.message,
      });
      continue;
    }
    await dispatchAfterSync(slot.id);
  }
  return { refusal: canRetry ? postsRemainResponse(route, provider, stillScheduled) : null, stillScheduled };
}
