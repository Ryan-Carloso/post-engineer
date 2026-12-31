import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { resolveYouTubeMetricsTarget } from '@/lib/metrics/youtube-account-resolution';
import { postgresWindowCounter } from '@/lib/rate-limit-shared';
import { getAuthenticatedClient } from '@/lib/upload/handlers';
import { takeYouTubeUserCall } from '@/lib/youtube-user-limits';
import { probeAutoCaption } from '@/lib/youtube-captions';
import { collectPostCaptions, type CaptionRunReport } from './caption-run';
import { takeCaptionBudget } from './caption-schedule';
import { createPostCaptionStore } from './caption-store';

export function collectUserCaptions(supabase: SupabaseClient, userId: string, deadline: Date): Promise<CaptionRunReport> {
  return collectPostCaptions({
    ...createPostCaptionStore(supabase, userId),
    takeBudget: async (now) => {
      const own = await takeYouTubeUserCall('caption', userId, now);
      return own.allowed && (await takeCaptionBudget(postgresWindowCounter, now));
    },
    resolveTarget: (target) => resolveYouTubeMetricsTarget(userId, target),
    probe: async (target) => probeAutoCaption(await getAuthenticatedClient(userId, target.accountId), target.externalId, 'srt'),
    now: () => new Date(),
    deadline,
    logger,
  });
}
