import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { deleteAccountFiles, hasAccountFiles } from '@/lib/account-deletion/delete-files';
import {
  cancelAccountTokenAlarms,
  deleteAccountKeys,
  deleteAccountPosts,
  deleteAccountRows,
  hasPublishingPost,
} from '@/lib/account-deletion/delete-rows';
import { PROVIDER_LABELS } from '@/lib/account-options';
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

class OutOfTimeError extends Error {}

type Blocked = { status: 'publishing' } | { status: 'scheduled_on_networks'; networks: string[] };

export type AccountDeletionResult = { status: 'deleted' } | { status: 'in_progress' } | Blocked;

async function readAccessUntil(supabase: Service, userId: string): Promise<string | null> {
  const { data, error } = await supabase.from('user_profiles').select('access_until').eq('id', userId).maybeSingle();
  if (error !== null) throw new Error(`access read failed: ${error.message}`);
  return data === null ? null : data.access_until;
}

async function revokeAccess(supabase: Service, userId: string): Promise<void> {
  const { error } = await supabase.rpc('revoke_access', { p_user_id: userId });
  if (error !== null) throw new Error(`revoke_access failed: ${error.message}`);
}

async function restoreAccess(supabase: Service, userId: string, accessUntil: string): Promise<void> {
  if (Date.parse(accessUntil) <= Date.now()) return;
  const { error } = await supabase.from('user_profiles').update({ access_until: accessUntil }).eq('id', userId);
  if (error !== null) logger.error('[account-delete] publishing access could not be restored', error, { userId, accessUntil });
}

async function endLive(supabase: Service, userId: string): Promise<string[]> {
  const active = await createLiveStore(supabase).findActiveSession(userId);
  if (active === null) return [];
  const ended = await liveService().end({ userId }, active.id);
  if (!ended.ok) throw new Error(`live session end failed: ${ended.message}`);
  const { status, destinations } = ended.value.session;
  if (status === 'ended') return [];
  return destinations.filter((item) => item.status === 'ready').map((item) => LIVE_PROVIDER_LABEL[item.provider]);
}

async function findBlock(
  supabase: Service,
  userId: string,
  leaveScheduledOnNetworks: boolean,
  checkTime: () => void,
): Promise<Blocked | null> {
  if (await hasPublishingPost(supabase, userId, new Date())) return { status: 'publishing' };
  const live = await endLive(supabase, userId);
  const native = await cancelNativeOfUser(userId, checkTime);
  const networks = [...new Set([...live, ...native.map((network) => PROVIDER_LABELS[network])])];
  return networks.length === 0 || leaveScheduledOnNetworks ? null : { status: 'scheduled_on_networks', networks };
}

async function stopPublishing(
  supabase: Service,
  userId: string,
  leaveScheduledOnNetworks: boolean,
  checkTime: () => void,
): Promise<Blocked | null> {
  if (await hasPublishingPost(supabase, userId, new Date())) return { status: 'publishing' };
  const accessUntil = await readAccessUntil(supabase, userId);
  let stopped = false;
  try {
    if (accessUntil !== null) await revokeAccess(supabase, userId);
    const block = await findBlock(supabase, userId, leaveScheduledOnNetworks, checkTime);
    stopped = block === null;
    return block;
  } finally {
    if (!stopped && accessUntil !== null) await restoreAccess(supabase, userId, accessUntil);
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
    logger.error('[account-delete] rows written during the deletion could not be swept', error, { userId });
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
