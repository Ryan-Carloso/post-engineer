import 'server-only';

import { trackApiEvent } from '@/lib/analytics';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { flushPostHog } from '@/lib/posthog-server';
import { syncMetricsAlarm } from './metrics-alarm';
import { USER_METRICS_BUDGET_MS, USER_METRICS_MAX_POSTS, type MetricsFireDeps } from './metrics-fire';
import { collectPostMetrics, createUserPostMetricsStore } from './post-metrics';
import { fetchProviderCounters } from './provider-counters';
import { resolveYouTubeMetricsTarget } from './youtube-account-resolution';

export function createMetricsFireDeps(): MetricsFireDeps {
  const supabase = createSupabaseServiceClient();
  return {
    async readAlarmState(userId) {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('metrics_alarm_version, metrics_alarm_set_at')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw new Error(`metrics alarm state read failed: ${error.message}`);
      if (data === null) return null;
      return { version: Number(data.metrics_alarm_version), confirmed: data.metrics_alarm_set_at !== null };
    },
    collect: (userId) => collectPostMetrics({
      ...createUserPostMetricsStore(supabase, userId),
      fetchCounters: fetchProviderCounters,
      resolveTarget: resolveYouTubeMetricsTarget,
      track: trackApiEvent,
      now: () => new Date(),
      maxPosts: USER_METRICS_MAX_POSTS,
      budgetMs: USER_METRICS_BUDGET_MS,
    }),
    rearm: (userId, fired) => syncMetricsAlarm(userId, { fired }),
    flush: flushPostHog,
  };
}
