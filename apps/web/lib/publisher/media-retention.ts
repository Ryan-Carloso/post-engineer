import type { SupabaseClient } from '@supabase/supabase-js';

export const FAILED_MEDIA_RETENTION_DAYS = 7;
const FAILED_MEDIA_RETENTION_MS = FAILED_MEDIA_RETENTION_DAYS * 24 * 60 * 60 * 1000;

interface OutcomeStatus {
  status?: unknown;
}

function outcomeList(outcomes: unknown): OutcomeStatus[] {
  if (!Array.isArray(outcomes)) return [];
  return outcomes.filter((item): item is OutcomeStatus => typeof item === 'object' && item !== null);
}

export function allAccountsPublished(outcomes: unknown): boolean {
  const list = outcomeList(outcomes);
  return list.length > 0 && list.every((outcome) => outcome.status === 'published');
}

function isRetryableSlot(status: string, outcomes: unknown): boolean {
  if (status === 'failed') return true;
  return status === 'published' && outcomeList(outcomes).some((outcome) => outcome.status === 'failed');
}

export type SlotRetryState = 'available' | 'media_expired' | null;

export function slotRetryState(
  status: string,
  outcomes: unknown,
  mediaExpiresAt: string | null,
  now: Date,
): SlotRetryState {
  if (!isRetryableSlot(status, outcomes)) return null;
  if (mediaExpiresAt === null) return 'media_expired';
  const expires = Date.parse(mediaExpiresAt);
  return !Number.isNaN(expires) && expires > now.getTime() ? 'available' : 'media_expired';
}

function failedMediaExpiresAt(now: Date): string {
  return new Date(now.getTime() + FAILED_MEDIA_RETENTION_MS).toISOString();
}

export async function retainSlotMedia(client: SupabaseClient, slotId: string, now: Date): Promise<void> {
  const { error } = await client.rpc('retain_slot_media', {
    p_slot_id: slotId,
    p_expires_at: failedMediaExpiresAt(now),
  });
  if (error) throw new Error(`retain_slot_media failed: ${error.message}`);
}
