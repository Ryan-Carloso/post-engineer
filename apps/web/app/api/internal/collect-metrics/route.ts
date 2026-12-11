import { withApiErrorReporting } from '@/lib/api-error-reporting';
import { NextResponse } from 'next/server';
import { readWakeupFire } from '@/lib/dispatch/fire-request';
import { logger } from '@/lib/logger';
import { answerMetricsFire } from '@/lib/metrics/metrics-fire';
import { createMetricsFireDeps } from '@/lib/metrics/metrics-fire-deps';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export const POST = withApiErrorReporting(
  'POST /api/internal/collect-metrics',
  async (request: Request): Promise<Response> => {
    const read = await readWakeupFire(request, 'metrics');
    if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status });
    const { fire } = read;
    try {
      const answer = await answerMetricsFire(createMetricsFireDeps(), fire.target.id, fire.version);
      if (answer.status !== 200) {
        logger.warn('[collect-metrics] next metrics alarm not set; the Worker retries the fire', {
          key: fire.key,
        });
      }
      const { status, ...body } = answer;
      return NextResponse.json(body, { status });
    } catch (error) {
      logger.error('[collect-metrics] wake-up could not be handled; the Worker retries it', error, {
        key: fire.key,
      });
      return NextResponse.json({ error: 'metrics wake-up failed' }, { status: 500 });
    }
  },
  { reportSuccess: false },
);
