import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ACTIVITY_HOOK_MIN_INTERVAL_MS,
  ACTIVITY_MAX_ACCOUNTS,
  ACTIVITY_MAX_SLOTS,
  ACTIVITY_OVERDUE_GRACE_MS,
  type ActivityHookStore,
  type TokenAccountExpiry,
} from '@/lib/dispatch/activity-hook';
import { TOKEN_REFRESH_PROVIDERS } from '@/lib/contracts/providers';
import { TOKEN_REFRESH_WINDOW_MS } from '@/lib/social-token-refresh';

function seconds(ms: number): string {
  return `${Math.round(ms / 1000)} seconds`;
}

function idsOf(data: unknown, label: string): string[] {
  if (!Array.isArray(data)) throw new Error(`${label} returned no list`);
  return data.map((row: unknown) => {
    const id = typeof row === 'object' && row !== null ? (row as Record<string, unknown>).id : row;
    if (typeof id !== 'string') throw new Error(`${label} returned a row without id`);
    return id;
  });
}

export function createActivityHookStore(supabase: SupabaseClient): ActivityHookStore {
  return {
    async claim(userId, now) {
      const { data, error } = await supabase.rpc('claim_activity_hook', {
        p_user_id: userId,
        p_now: now.toISOString(),
        p_min_interval: seconds(ACTIVITY_HOOK_MIN_INTERVAL_MS),
      });
      if (error) throw new Error(`claim_activity_hook failed: ${error.message}`);
      return data === true;
    },
    async nativeSeedSlots(userId) {
      const { data, error } = await supabase
        .from('scheduled_posts')
        .select('id')
        .eq('user_id', userId)
        .eq('status', 'ready')
        .order('dispatch_at', { ascending: true })
        .limit(ACTIVITY_MAX_SLOTS);
      if (error) throw new Error(`scheduled_posts native seed read failed: ${error.message}`);
      return idsOf(data, 'scheduled_posts native seed');
    },
    async rearmSlots(userId, now) {
      const { data, error } = await supabase.rpc('rearm_user_slot_dispatch', {
        p_user_id: userId,
        p_now: now.toISOString(),
        p_grace: seconds(ACTIVITY_OVERDUE_GRACE_MS),
        p_limit: ACTIVITY_MAX_SLOTS,
      });
      if (error) throw new Error(`rearm_user_slot_dispatch failed: ${error.message}`);
      return idsOf(data, 'rearm_user_slot_dispatch');
    },
    async tokenAccounts(userId, now) {
      const floor = new Date(now.getTime() - TOKEN_REFRESH_WINDOW_MS);
      const { data, error } = await supabase
        .from('social_accounts')
        .select('id, provider, token_expires_at')
        .eq('user_id', userId)
        .eq('needs_reconnect', false)
        .in('provider', [...TOKEN_REFRESH_PROVIDERS])
        .gt('token_expires_at', floor.toISOString())
        .order('token_expires_at', { ascending: true })
        .limit(ACTIVITY_MAX_ACCOUNTS);
      if (error) throw new Error(`social_accounts token expiry read failed: ${error.message}`);
      if (!Array.isArray(data)) throw new Error('social_accounts token expiry read returned no list');
      const accounts: TokenAccountExpiry[] = [];
      for (const row of data as Array<{ id: unknown; provider: unknown; token_expires_at: unknown }>) {
        if (typeof row.id === 'string' && typeof row.provider === 'string' && typeof row.token_expires_at === 'string') {
          accounts.push({ id: row.id, expiresAt: row.token_expires_at, provider: row.provider });
        }
      }
      return accounts;
    },
    async metricsAlarmStale(userId, now) {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('metrics_alarm_at, metrics_alarm_set_at')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw new Error(`metrics alarm state read failed: ${error.message}`);
      if (data === null) return false;
      const row = data as { metrics_alarm_at: unknown; metrics_alarm_set_at: unknown };
      if (row.metrics_alarm_set_at === null) return true;
      return typeof row.metrics_alarm_at === 'string'
        && Date.parse(row.metrics_alarm_at) <= now.getTime() - ACTIVITY_OVERDUE_GRACE_MS;
    },
  };
}
