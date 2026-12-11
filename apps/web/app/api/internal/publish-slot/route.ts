import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { after, NextResponse } from 'next/server';
import { readWakeupFire } from '@/lib/dispatch/fire-request';
import { logger } from '@/lib/logger';
import { createRunOneDeps } from '@/lib/publisher/fired-slot';
import { answerFiredSlot } from '@/lib/publisher/run-one';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorReporting(
  'POST /api/internal/publish-slot',
  async (request: Request): Promise<Response> => {
    const read = await readWakeupFire(request, 'slot');
    if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status });
    const { fire } = read;
    try {
      const answer = await answerFiredSlot(createRunOneDeps(), fire.target.id, fire.version);
      if (answer.status === 202) after(answer.work);
      return NextResponse.json({ outcome: answer.outcome }, { status: answer.status });
    } catch (error) {
      logger.error('[publish-slot] wake-up could not be handled; the Worker retries it', error, {
        key: fire.key,
      });
      return NextResponse.json({ error: 'publish wake-up failed' }, { status: 500 });
    }
  },
  { reportSuccess: false },
);
