import 'server-only';

import { setTimeout as sleep } from 'node:timers/promises';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deleteAccountFiles, hasAccountFiles } from '@/lib/account-deletion/delete-files';
import {
  cancelAccountTokenAlarms,
  deleteAccountKeys,
  deleteAccountPosts,
  deleteAccountRows,
  hasPublishingPost,
} from '@/lib/account-deletion/delete-rows';
import { LIVE_PROVIDER_LABEL } from '@/lib/live-providers';
import { liveService } from '@/lib/live-route';
import { createLiveStore } from '@/lib/live-store';
import { logger } from '@/lib/logger';
import { cancelNativeOfUser } from '@/lib/native/sync-actions';
import type { Database } from '@/lib/supabase/database.gen';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { WhopService } from '@/lib/whop/whop-service';
import { WhopStore } from '@/lib/whop/whop-store';

type Service = SupabaseClient<Database>;

const TIME_BUDGET_MS = 240_000;
const RESTORE_ATTEMPTS = 3;
const RESTORE_DELAY_MS = 250;

class OutOfTimeError extends Error {}

type Blocked = { status: 'publishing' } | { status: 'scheduled_on_networks'; networks: string[] };

export type AccountDeletionResult = { status: 'deleted' } | { status: 'in_progress' } | Blocked;

async function readAccessUntil(supabase: Service, userId: string): Promise<string | null> {
  const { data, error } = await supabase.from('user_profiles').select('access_until').eq('id', userId).maybeSingle();
  if (error !== null) throw new Error(`access read failed: ${error.message}`);
  return data === null ? null : data.access_until;
}

async function pauseAccess(supabase: Service, userId: string): Promise<string | null> {
  const { error } = await supabase.rpc('revoke_access', { p_user_id: userId });
  if (error !== null) throw new Error(`revoke_access failed: ${error.message}`);
  return readAccessUntil(supabase, userId);
}

async function restoreAccess(
  supabase: Service,
  userId: string,
  accessUntil: string,
  pausedAt: string | null,
): Promise<void> {
  if (Date.parse(accessUntil) <= Date.now()) return;
  for (let attempt = 1; ; attempt += 1) {
    const restore = supabase.from('user_profiles').update({ access_until: accessUntil }).eq('id', userId);
    const { error } = await (pausedAt === null ? restore : restore.eq('access_until', pausedAt));
    if (error === null) return;
    if (attempt === RESTORE_ATTEMPTS) {
      logger.error('[account-delete] publishing access could not be restored', error, { user_id: userId, access_until: accessUntil });
      throw new Error(`access restore failed: ${error.message}`);
    }
    await sleep(RESTORE_DELAY_MS * attempt);
  }
}

async function endLive(supabase: Service, userId: string, refused: Map<string, string[]>): Promise<void> {
  const active = await createLiveStore(supabase).findActiveSession(userId);
  if (active === null || refused.has(active.id)) return;
  const ended = await liveService().end({ userId }, active.id);
  if (!ended.ok) throw new Error(`live session end failed: ${ended.message}`);
  const { status, destinations } = ended.value.session;
  if (status === 'ended') return;
  const open = destinations.filter((item) => item.status === 'ready').map((item) => LIVE_PROVIDER_LABEL[item.provider]);
  refused.set(active.id, open);
}

async function stopPublishing(
  supabase: Service,
  userId: string,
  leaveScheduledOnNetworks: boolean,
  checkTime: () => void,
): Promise<Blocked | null> {
  const refused = new Map<string, string[]>();
  const findBlock = async (): Promise<Blocked | null> => {
    if (await hasPublishingPost(supabase, userId, new Date())) return { status: 'publishing' };
    await endLive(supabase, userId, refused);
    await cancelNativeOfUser(userId, refused, checkTime);
    if (refused.size === 0 || leaveScheduledOnNetworks) return null;
    return { status: 'scheduled_on_networks', networks: [...new Set([...refused.values()].flat())] };
  };
  const early = await findBlock();
  if (early !== null) return early;
  const accessUntil = await readAccessUntil(supabase, userId);
  if (accessUntil === null) return findBlock();
  let stopped = false;
  let pausedAt: string | null = null;
  try {
    pausedAt = await pauseAccess(supabase, userId);
    const block = await findBlock();
    stopped = block === null;
    return block;
  } finally {
    if (!stopped) await restoreAccess(supabase, userId, accessUntil, pausedAt);
  }
}

async function disconnectWhop(supabase: Service, userId: string): Promise<void> {
  const store = new WhopStore(supabase);
  const service = new WhopService(store);
  for (const connection of await store.connectionsForOwner(userId)) {
    await service.disconnect(userId, connection.persona_id);
  }
}

async function deleteAuthUser(supabase: Service, userId: string): Promise<void> {
  const { error } = await supabase.auth.admin.deleteUser(userId);
  if (error !== null && error.status !== 404) throw new Error(`auth user delete failed: ${error.message}`);
}

async function eraseAccount(supabase: Service, userId: string, checkTime: () => void): Promise<void> {
  await deleteAccountKeys(supabase, userId);
  await disconnectWhop(supabase, userId);
  await deleteAccountPosts(supabase, userId, checkTime);
  await cancelAccountTokenAlarms(supabase, userId);
  await deleteAccountFiles(supabase, userId, checkTime);
  checkTime();
  await deleteAccountRows(supabase, userId);
  if (await hasAccountFiles(supabase, userId)) throw new Error('account files are still stored');
  await deleteAuthUser(supabase, userId);
}

async function sweepLateRows(supabase: Service, userId: string): Promise<void> {
  try {
    await deleteAccountRows(supabase, userId);
  } catch (error) {
    logger.error('[account-delete] rows written during the deletion could not be swept', error, { user_id: userId });
  }
}

export async function deleteAccount(
  userId: string,
  options: { leaveScheduledOnNetworks: boolean },
): Promise<AccountDeletionResult> {
  const supabase = createSupabaseServiceClient();
  const deadline = Date.now() + TIME_BUDGET_MS;
  const checkTime = (): void => {
    if (Date.now() >= deadline) throw new OutOfTimeError();
  };
  try {
    await hasAccountFiles(supabase, userId);
    const block = await stopPublishing(supabase, userId, options.leaveScheduledOnNetworks, checkTime);
    if (block !== null) return block;
    await eraseAccount(supabase, userId, checkTime);
    await sweepLateRows(supabase, userId);
    return { status: 'deleted' };
  } catch (error) {
    if (error instanceof OutOfTimeError) return { status: 'in_progress' };
    throw error;
  }
}
