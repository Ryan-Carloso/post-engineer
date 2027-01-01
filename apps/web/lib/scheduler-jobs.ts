import 'server-only';

import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { collectPostMetrics, createPostMetricsStore } from '@/lib/metrics/post-metrics';
import { fetchProviderCounters } from '@/lib/metrics/provider-counters';
import { resolveYouTubeMetricsTarget } from '@/lib/metrics/youtube-account-resolution';
import { reportBrokenAccount } from '@/lib/account-broken';
import { trackApiEvent } from '@/lib/analytics';
import { flushPostHog } from '@/lib/posthog-server';
import { logger } from '@/lib/logger';
import { announcePublishScheduler, runPublishDueTick } from '@/lib/publisher/job';
import { sweepExpiredSlotMedia } from '@/lib/publisher/slot-media-sweep';
import { purgeExpiredCaptionText } from '@/lib/post-captions/caption-store';
import { createScheduler, type SchedulerHandle, type SchedulerJob } from '@/lib/scheduler';
import {
  createSupabaseVideoUploadStore,
  sweepExpiredVideoUploads,
} from '@/lib/videos/signed-upload';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';
import { refreshExpiringSocialTokens } from '@/lib/social-token-refresh';
import { WhopService } from '@/lib/whop/whop-service';
import { createTokenRefreshDeps } from '@/lib/social-token-refresh-deps';
import {
  getSchedulerLastSuccess,
  recordSchedulerSuccess,
  releaseSchedulerLease,
  tryAcquireSchedulerLease,
} from '@/lib/scheduler-lease';

async function runPostMetricsTick(): Promise<void> {
  const supabase = createSupabaseServiceClient();
  const store = createPostMetricsStore(supabase);
  const report = await collectPostMetrics({
    ...store,
    fetchCounters: fetchProviderCounters,
    resolveTarget: resolveYouTubeMetricsTarget,
    track: trackApiEvent,
    reportDeadAccount: (ownerId, target, error) =>
      reportBrokenAccount({ userId: ownerId, provider: target.provider, accountId: target.accountId }, error),
    now: () => new Date(),
  });
  if (report.errors.length > 0) {
    logger.error('[scheduler/post-metrics] completed with errors', null, {
      errors: report.errors,
    });
  }
  await flushPostHog();
}

async function purgeCaptionTextTick(): Promise<void> {
  try {
    const captions = await purgeExpiredCaptionText(createSupabaseServiceClient(), new Date());
    if (captions > 0) {
      logger.info('[scheduler/video-upload-sweep] purged expired caption text', { purged: captions });
    }
  } catch (error) {
    logger.error('[scheduler/video-upload-sweep] expired caption text not purged; the next sweep retries', error);
  }
}

async function runVideoUploadSweepTick(): Promise<void> {
  await purgeCaptionTextTick();
  const removed = await sweepExpiredVideoUploads(
    createSupabaseVideoUploadStore(),
    createVideoUploadStorage(),
    new Date(),
  );
  if (removed > 0) {
    logger.info('[scheduler/video-upload-sweep] removed expired uploads', { removed });
  }
  const slots = await sweepExpiredSlotMedia(createSupabaseServiceClient(), new Date());
  if (slots > 0) {
    logger.info('[scheduler/video-upload-sweep] removed media of finished posts', { removed: slots });
  }
}

async function runSocialTokenRefreshTick(): Promise<void> {
  const report = await refreshExpiringSocialTokens(createTokenRefreshDeps());
  logger.info('[scheduler/social-token-refresh] completed', { ...report });
  await flushPostHog();
}

async function runWhopReconciliationTick(): Promise<void> {
  const report = await new WhopService().reconcile();
  logger.info('[scheduler/whop-reconciliation] completed', { ...report });
  await flushPostHog();
}

const SCHEDULER_TICK_MS = 60 * 1000;

export const SCHEDULER_JOBS: SchedulerJob[] = [
  {
    name: 'publish-due',
    dueAfterMs: 0,
    leaseTtlSeconds: 120,
    successEvent: null,
    routeLabel: 'internal:publish-due',
    run: runPublishDueTick,
  },
  {
    name: 'post-metrics',
    dueAfterMs: 60 * 60 * 1000,
    leaseTtlSeconds: 30 * 60,
    successEvent: 'post_metrics_run',
    routeLabel: 'POST /api/cron/post-metrics',
    run: runPostMetricsTick,
  },
  {
    name: 'video-upload-sweep',
    dueAfterMs: 60 * 60 * 1000,
    leaseTtlSeconds: 5 * 60,
    successEvent: 'video_upload_sweep',
    routeLabel: 'internal:video-upload-sweep',
    run: runVideoUploadSweepTick,
  },
  {
    name: 'whop-reconciliation',
    dueAfterMs: 24 * 60 * 60 * 1000,
    leaseTtlSeconds: 30 * 60,
    successEvent: 'whop_reconciliation_run',
    routeLabel: 'internal:whop-reconciliation',
    run: runWhopReconciliationTick,
  },
  {
    name: 'social-token-refresh',
    dueAfterMs: 24 * 60 * 60 * 1000,
    leaseTtlSeconds: 30 * 60,
    successEvent: 'social_token_refresh_run',
    routeLabel: 'internal:social-token-refresh',
    run: runSocialTokenRefreshTick,
  },
];

export function isSchedulerEnabled(): boolean {
  if (isWakeupDispatch()) return false;
  const flag = process.env.SCHEDULER_ENABLED;
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return process.env.NODE_ENV === 'production';
}

export function startInternalScheduler(): SchedulerHandle | null {
  if (!isSchedulerEnabled()) return null;
  const handle = createScheduler({
    jobs: SCHEDULER_JOBS,
    tickMs: SCHEDULER_TICK_MS,
    getLastSuccess: getSchedulerLastSuccess,
    acquireLease: async (job, ttlSeconds, holder) => {
      const acquired = await tryAcquireSchedulerLease(job, ttlSeconds, holder);
      return { acquired };
    },
    recordSuccess: recordSchedulerSuccess,
    releaseLease: releaseSchedulerLease,
    track: trackApiEvent,
    logger,
    holder: `${process.env.HOSTNAME ?? 'web'}:${process.pid}`,
    now: () => Date.now(),
  });
  handle.start();
  announcePublishScheduler();
  logger.info('[scheduler] started', {
    jobs: SCHEDULER_JOBS.map((job) => job.name),
  });
  return handle;
}
