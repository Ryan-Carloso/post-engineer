import { attachApiErrorProperties, withApiErrorReporting } from '@/lib/api-error-reporting';
import { after, NextResponse } from 'next/server';
import { readWakeupFire } from '@/lib/dispatch/fire-request';
import { apiErrorResponse } from '@/lib/api-error';
import { answerMetricsFire } from '@/lib/metrics/metrics-fire';
import { createMetricsFireDeps } from '@/lib/metrics/metrics-fire-deps';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorReporting(
  'POST /api/internal/collect-metrics',
  async (request: Request): Promise<Response> => {
    const read = await readWakeupFire(request, 'metrics');
    if (!read.ok)
      return apiErrorResponse(read.status, read.error, { route: 'POST /api/internal/collect-metrics' });
    const { fire } = read;
    try {
      const answer = await answerMetricsFire(createMetricsFireDeps(), fire.target.id, fire.version);
      if (answer.status === 202) after(answer.work);
      const response = NextResponse.json({ outcome: answer.outcome }, { status: answer.status });
      attachApiErrorProperties(response, { outcome: answer.outcome });
      return response;
    } catch (error) {
      return apiErrorResponse(500, 'metrics wake-up failed', {
        route: 'POST /api/internal/collect-metrics',
        code: 'INTERNAL_ERROR',
        cause: error,
        logMessage: 'wake-up could not be handled; the Worker retries it',
        metadata: { key: fire.key },
      });
    }
  },
);
