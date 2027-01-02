import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { syncSlotsDispatch } from '@/lib/dispatch/dispatch';
import { syncMediaExpiry } from '@/lib/dispatch/media-expiry';
import { cancelTokenAlarm, hasRefreshableToken } from '@/lib/dispatch/token-alarm';
import { mapWithConcurrency } from '@/lib/concurrency';
import { ATTEMPT_LEASE_SECONDS } from '@/lib/publisher/constants';
import type { Database } from '@/lib/supabase/database.gen';

type Service = SupabaseClient<Database>;

const POST_PAGE_SIZE = 100;
const ALARM_CONCURRENCY = 10;
const LATE_UPLOAD_WINDOW_MS = 20 * 60 * 1000;
const LATE_UPLOAD_HOLD_MS = 75 * 60 * 1000;

const KEY_TABLES = ['user_api_keys', 'mcp_oauth_refresh_tokens', 'mcp_oauth_used_codes'] as const;

const USER_TABLES = [
  'schedules',
  'social_accounts',
  'video_scripts',
  'publish_ledger',
  'user_tool_configs',
  'owner_alert_notices',
  'oauth_states',
  'persona_memories',
  'persona_bible_versions',
  'personas',
  'metrics_daily_summaries',
] as const;

const OWNER_TABLES = [
  'prompt_versions',
  'user_prompts',
  'whop_connections',
  'whop_oauth_states',
  'whop_creation_intents',
  'whop_checkout_links',
  'whop_ledger',
] as const;

function assertDone(label: string, error: { message: string } | null): void {
  if (error !== null) throw new Error(`${label} failed: ${error.message}`);
}

export async function hasPublishingPost(supabase: Service, userId: string, now: Date): Promise<boolean> {
  const { data, error } = await supabase
    .from('scheduled_posts')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'publishing')
    .gt('publish_not_before', now.toISOString())
    .lte('publish_not_before', new Date(now.getTime() + ATTEMPT_LEASE_SECONDS * 1000).toISOString())
    .limit(1);
  if (error !== null) throw new Error(`publishing posts read failed: ${error.message}`);
  return data.length > 0;
}

export async function deleteAccountKeys(supabase: Service, userId: string): Promise<void> {
  for (const table of KEY_TABLES) {
    const { error } = await supabase.from(table).delete().eq('user_id', userId);
    assertDone(`${table} delete`, error);
  }
}

export async function deleteAccountPosts(supabase: Service, userId: string, checkTime: () => void): Promise<void> {
  for (;;) {
    checkTime();
    const page = await supabase.from('scheduled_posts').select('id').eq('user_id', userId).order('id').limit(POST_PAGE_SIZE);
    if (page.error !== null) throw new Error(`scheduled_posts read failed: ${page.error.message}`);
    if (page.data.length === 0) return;
    const now = Date.now();
    const leaseEnd = new Date(now + ATTEMPT_LEASE_SECONDS * 1000).toISOString();
    const deleted = await supabase
      .from('scheduled_posts')
      .delete()
      .eq('user_id', userId)
      .in('id', page.data.map((post) => post.id))
      .or(
        `status.neq.publishing,publish_not_before.is.null,publish_not_before.lte.${new Date(now).toISOString()},publish_not_before.gt.${leaseEnd}`,
      )
      .select('id');
    if (deleted.error !== null) throw new Error(`scheduled_posts delete failed: ${deleted.error.message}`);
    if (deleted.data.length === 0) throw new Error('scheduled_posts delete stopped: a post is still publishing');
    await syncSlotsDispatch(deleted.data.map((post) => post.id));
  }
}

export async function cancelAccountTokenAlarms(supabase: Service, userId: string): Promise<void> {
  const { data, error } = await supabase.from('social_accounts').select('id, provider').eq('user_id', userId);
  if (error !== null) throw new Error(`social_accounts read failed: ${error.message}`);
  const refreshed = data.filter((account) => hasRefreshableToken(account.provider));
  await mapWithConcurrency(refreshed, ALARM_CONCURRENCY, (account) => cancelTokenAlarm(account.id));
}

async function releaseUploads(supabase: Service, userId: string, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - LATE_UPLOAD_WINDOW_MS).toISOString();
  const expiresAt = new Date(now.getTime() + LATE_UPLOAD_HOLD_MS).toISOString();
  const late = await supabase
    .from('video_uploads')
    .update({ status: 'pending', consumed_at: null, expires_at: expiresAt })
    .eq('user_id', userId)
    .gt('created_at', cutoff)
    .select('id');
  if (late.error !== null) throw new Error(`video_uploads update failed: ${late.error.message}`);
  const alarms = await Promise.all(late.data.map((upload) => syncMediaExpiry('video_upload', upload.id, expiresAt)));
  if (alarms.includes('failed')) throw new Error('video_uploads expiry alarm was not set');
  const { error } = await supabase.from('video_uploads').delete().eq('user_id', userId).lte('created_at', cutoff);
  assertDone('video_uploads delete', error);
}

export async function deleteAccountRows(supabase: Service, userId: string): Promise<void> {
  await releaseUploads(supabase, userId, new Date());
  for (const table of USER_TABLES) {
    const { error } = await supabase.from(table).delete().eq('user_id', userId);
    assertDone(`${table} delete`, error);
  }
  for (const table of OWNER_TABLES) {
    const { error } = await supabase.from(table).delete().eq('owner_id', userId);
    assertDone(`${table} delete`, error);
  }
  await deleteAccountKeys(supabase, userId);
  const { error } = await supabase.from('user_profiles').delete().eq('id', userId);
  assertDone('user_profiles delete', error);
}
