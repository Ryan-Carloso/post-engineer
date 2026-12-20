import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { decideProposalRoute } from '@/lib/persona-bible-proposal-responses';

const ROUTE = 'POST /api/persona/bible/proposals/[id]/approve';

export const POST = withApiErrorReporting(
  ROUTE,
  (request: Request, context: { params: Promise<{ id: string }> }) => decideProposalRoute(request, context, ROUTE, true),
  { getUserId: resolveReportingUserId },
);
