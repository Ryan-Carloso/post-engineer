import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { answerWakeupFire } from '@/lib/dispatch/fire-route';
import { answerTokenFire } from '@/lib/dispatch/token-fire';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorReporting(
  'POST /api/internal/refresh-token',
  async (request: Request): Promise<Response> => {
    return answerWakeupFire(request, 'token', 'refresh-token', async (fire) => {
      const outcome = await answerTokenFire(fire.target.id, fire.at);
      return { outcome, retry: outcome === 'failed' };
    });
  },
  { reportSuccess: false },
);
