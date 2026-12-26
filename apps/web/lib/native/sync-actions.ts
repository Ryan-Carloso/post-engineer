import 'server-only';

import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { logger } from '@/lib/logger';
import type { NativeRefusal } from '@/lib/native/sync-messages';
import {
  cancelNativeAccount,
  cancelNativeForSlot,
  cancellableNativeOutcomes,
  clearNativeForReupload,
  resyncNativeAccount,
  syncNativeEdit,
  type NativeSyncEdit,
  type NativeSyncSlot,
} from '@/lib/native/sync';
import {
  loadNativeSyncSlot,
  loadNativeSyncSlotsOfAccount,
  loadNativeSyncSlotsOfSchedule,
  loadNativeSyncSlotsOfUser,
  nativeSyncDeps,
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
  const supabase = createSupabaseServiceClient();
  for (const scheduleId of scheduleIds) {
    const slots = await loadNativeSyncSlotsOfSchedule(supabase, scheduleId, userId);
    const failure = await cancelAll(route, slots);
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

export async function cancelNativeOfUser(userId: string, checkTime: () => void): Promise<NativeNetwork[]> {
  const supabase = createSupabaseServiceClient();
  const deps = nativeSyncDeps();
  const refused = new Set<NativeNetwork>();
  let afterId: string | null = null;
  for (;;) {
    const slots: NativeSyncSlot[] = await loadNativeSyncSlotsOfUser(supabase, userId, afterId);
    if (slots.length === 0) return [...refused];
    for (const slot of slots) {
      afterId = slot.id;
      if (cancellableNativeOutcomes(slot).length === 0) continue;
      checkTime();
      const result = await cancelNativeForSlot({ slot }, deps);
      if (!result.ok) cancellableNativeOutcomes(slot).forEach((outcome) => refused.add(outcome.native.network));
      await dispatchAfterSync(slot.id);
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

export async function cancelNativeOnAccountDisconnect(
  route: string,
  userId: string,
  provider: NativeNetwork,
  accountId: string,
): Promise<void> {
  const slots = await loadNativeSyncSlotsOfAccount(createSupabaseServiceClient(), userId, provider, accountId);
  const deps = nativeSyncDeps();
  for (const slot of slots) {
    const result = await cancelNativeAccount({ slot, provider, accountId }, deps);
    if (!result.ok) {
      logger.warn('[native] a scheduled item stayed on the network after the account was disconnected', {
        route,
        slotId: slot.id,
        provider,
        accountId,
        reason: result.refusal.message,
      });
      continue;
    }
    await dispatchAfterSync(slot.id);
  }
}
