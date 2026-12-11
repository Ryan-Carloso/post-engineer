import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ACTIVITY_HOOK_MIN_INTERVAL_MS,
  ACTIVITY_MAX_ACCOUNTS,
  ACTIVITY_MAX_MEDIA,
  ACTIVITY_MAX_SLOTS,
  ACTIVITY_OVERDUE_GRACE_MS,
  type ActivityHookStore,
  type OverdueMedia,
  type TokenAccountExpiry,
} from '@/lib/dispatch/activity-hook';
import { TOKEN_REFRESH_PROVIDERS } from '@/lib/social-token-refresh';

function seconds(ms: number): string {
  return `${Math.round(ms / 1000)} seconds`;
}

function overdueBefore(now: Date): string {
  return new Date(now.getTime() - ACTIVITY_OVERDUE_GRACE_MS).toISOString();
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
      const { data, error } = await supabase
        .from('social_accounts')
        .select('id, token_expires_at')
        .eq('user_id', userId)
        .in('provider', [...TOKEN_REFRESH_PROVIDERS])
        .gt('token_expires_at', now.toISOString())
        .order('token_expires_at', { ascending: true })
        .limit(ACTIVITY_MAX_ACCOUNTS);
      if (error) throw new Error(`social_accounts token expiry read failed: ${error.message}`);
      if (!Array.isArray(data)) throw new Error('social_accounts token expiry read returned no list');
      const accounts: TokenAccountExpiry[] = [];
      for (const row of data as Array<{ id: unknown; token_expires_at: unknown }>) {
        if (typeof row.id === 'string' && typeof row.token_expires_at === 'string') {
          accounts.push({ id: row.id, expiresAt: row.token_expires_at });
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
    async overdueMedia(userId, now) {
      const before = overdueBefore(now);
      const uploads = await supabase
        .from('video_uploads')
        .select('id')
        .eq('user_id', userId)
        .in('status', ['pending', 'ready'])
        .lte('expires_at', before)
        .order('expires_at', { ascending: true })
        .limit(ACTIVITY_MAX_MEDIA);
      if (uploads.error) throw new Error(`video_uploads expiry read failed: ${uploads.error.message}`);
      const items: OverdueMedia[] = idsOf(uploads.data, 'video_uploads').map((id) => ({ kind: 'video_upload', id }));
      const room = ACTIVITY_MAX_MEDIA - items.length;
      if (room <= 0) return items;
      const images = await supabase
        .from('scheduled_posts')
        .select('id')
        .eq('user_id', userId)
        .eq('media_kind', 'image')
        .in('status', ['failed', 'published'])
        .lte('media_expires_at', before)
        .order('media_expires_at', { ascending: true })
        .limit(room);
      if (images.error) throw new Error(`scheduled_posts image expiry read failed: ${images.error.message}`);
      return [...items, ...idsOf(images.data, 'scheduled_posts').map((id): OverdueMedia => ({ kind: 'slot_image', id }))];
    },
  };
}
