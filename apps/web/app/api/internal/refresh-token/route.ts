import { answerWakeupFire } from '@/lib/dispatch/fire-route';
import { answerTokenFire } from '@/lib/dispatch/token-fire';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return answerWakeupFire(request, 'token', 'refresh-token', async (fire) => {
    const outcome = await answerTokenFire(fire.target.id, fire.at);
    return { outcome, retry: outcome === 'failed' };
  });
}
