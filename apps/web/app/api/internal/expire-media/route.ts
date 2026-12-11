import { answerWakeupFire } from '@/lib/dispatch/fire-route';
import { answerMediaFire } from '@/lib/dispatch/media-fire';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return answerWakeupFire(request, 'media', 'expire-media', async (fire) => {
    const outcome = await answerMediaFire(fire.target, fire.at);
    return { outcome, retry: outcome === 'failed' };
  });
}
