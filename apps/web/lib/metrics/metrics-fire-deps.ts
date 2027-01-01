import 'server-only';

import { reportBrokenAccount } from '@/lib/account-broken';
import { trackApiEvent } from '@/lib/analytics';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { flushPostHog } from '@/lib/posthog-server';
import { collectUserCaptions } from '@/lib/post-captions/caption-deps';
import { purgeExpiredCaptionText } from '@/lib/post-captions/caption-store';
import { evaluateUserExperiments } from '@/lib/experiments/ab-run';
import { storeDailySnapshots } from './live-counts-store';
import { syncMetricsAlarm } from './metrics-alarm';
import { USER_METRICS_BUDGET_MS, USER_METRICS_MAX_POSTS, type MetricsFireDeps } from './metrics-fire';
import { collectPostMetrics, createUserPostMetricsStore } from './post-metrics';
import { fetchProviderCounters } from './provider-counters';
import { resolveYouTubeMetricsTarget } from './youtube-account-resolution';

export function createMetricsFireDeps(): MetricsFireDeps {
  const supabase = createSupabaseServiceClient();
  return {
    async claim(userId, version) {
      const { data, error } = await supabase
        .from('user_profiles')
        .update({ metrics_alarm_version: version + 1, metrics_alarm_set_at: null })
        .eq('id', userId)
        .eq('metrics_alarm_version', version)
        .select('metrics_alarm_version');
      if (error) throw new Error(`metrics fire claim failed: ${error.message}`);
      if (!Array.isArray(data)) throw new Error('metrics fire claim returned no rows');
      if (data.length > 0) return { outcome: 'claimed' };
      const { data: state, error: readError } = await supabase
        .from('user_profiles')
        .select('metrics_alarm_set_at')
        .eq('id', userId)
        .maybeSingle();
      if (readError) throw new Error(`metrics alarm state read failed: ${readError.message}`);
      if (state === null) return { outcome: 'missing' };
      const row = state as { metrics_alarm_set_at: unknown };
      return { outcome: 'stale', confirmed: row.metrics_alarm_set_at !== null };
    },
    purgeCaptionText: (now) => purgeExpiredCaptionText(supabase, now),
    snapshotDay: (userId) => storeDailySnapshots(supabase, userId),
    collect: (userId) => collectPostMetrics({
      ...createUserPostMetricsStore(supabase, userId),
      fetchCounters: fetchProviderCounters,
      resolveTarget: resolveYouTubeMetricsTarget,
      track: trackApiEvent,
      reportDeadAccount: (ownerId, target, error) =>
        reportBrokenAccount({ userId: ownerId, provider: target.provider, accountId: target.accountId }, error),
      now: () => new Date(),
      maxPosts: USER_METRICS_MAX_POSTS,
      budgetMs: USER_METRICS_BUDGET_MS,
    }),
    collectCaptions: (userId, deadline) => collectUserCaptions(supabase, userId, deadline),
    evaluateExperiments: (userId, deadline) => evaluateUserExperiments(supabase, userId, logger, deadline),
    rearm: (userId, fired) => syncMetricsAlarm(userId, { fired }),
    flush: flushPostHog,
    logger,
    now: () => new Date(),
  };
}
