import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { decideTestRoute } from '@/lib/experiments/ab-decide-route';

const ROUTE = 'POST /api/experiments/tests/[id]/approve';

export const POST = withApiErrorReporting(
  ROUTE,
  (request: Request, context: { params: Promise<{ id: string }> }) => decideTestRoute(request, context, ROUTE, true),
  { getUserId: resolveReportingUserId },
);
