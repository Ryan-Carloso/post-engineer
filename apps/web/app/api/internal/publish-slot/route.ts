import { attachApiErrorProperties, withApiErrorReporting } from '@/lib/api-error-reporting';
import { after, NextResponse } from 'next/server';
import { readWakeupFire } from '@/lib/dispatch/fire-request';
import { apiErrorResponse } from '@/lib/api-error';
import { createRunOneDeps } from '@/lib/publisher/fired-slot';
import { answerFiredSlot } from '@/lib/publisher/run-one';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorReporting(
  'POST /api/internal/publish-slot',
  async (request: Request): Promise<Response> => {
    const read = await readWakeupFire(request, 'slot');
    if (!read.ok)
      return apiErrorResponse(read.status, read.error, { route: 'POST /api/internal/publish-slot' });
    const { fire } = read;
    try {
      const answer = await answerFiredSlot(createRunOneDeps(), fire.target.id, fire.version);
      if (answer.status === 202) after(answer.work);
      const response = NextResponse.json({ outcome: answer.outcome }, { status: answer.status });
      attachApiErrorProperties(response, { outcome: answer.outcome });
      return response;
    } catch (error) {
      return apiErrorResponse(500, 'publish wake-up failed', {
        route: 'POST /api/internal/publish-slot',
        code: 'INTERNAL_ERROR',
        cause: error,
        logMessage: 'wake-up could not be handled; the Worker retries it',
        metadata: { key: fire.key },
      });
    }
  },
);
