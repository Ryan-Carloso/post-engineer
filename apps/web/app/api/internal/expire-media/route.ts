import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { answerWakeupFire } from '@/lib/dispatch/fire-route';
import { answerMediaFire } from '@/lib/dispatch/media-fire';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorReporting(
  'POST /api/internal/expire-media',
  async (request: Request): Promise<Response> => {
    return answerWakeupFire(request, 'media', 'expire-media', async (fire) => {
      const outcome = await answerMediaFire(fire.target, fire.at);
      return { outcome, retry: outcome === 'failed' };
    });
  },
  { reportSuccess: false },
);
