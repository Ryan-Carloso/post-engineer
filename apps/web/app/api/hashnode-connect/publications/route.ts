import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { isFilled, readConnectFields } from '@/lib/connect-fields';
import { HashnodePublicationsBodySchema, type HashnodePublicationSummary } from '@/lib/contracts/accounts';
import { reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { listHashnodePublications, type HashnodePublication } from '@/lib/hashnode';
import { hashnodeConnectFailure } from '@/lib/hashnode-connect-errors';

const ROUTE = 'POST /api/hashnode-connect/publications';

function publicationSummaryOf(publication: HashnodePublication): HashnodePublicationSummary {
  const avatar = publication.favicon ?? publication.author?.profilePicture ?? undefined;
  return {
    id: publication.id,
    title: publication.displayTitle !== '' ? publication.displayTitle : publication.title,
    url: publication.url,
    host: publication.host,
    ...(avatar === undefined || avatar === '' ? {} : { avatarUrl: avatar }),
  };
}

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.hashnodePublications);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) {
    return routeErrorResponse(401, 'Authentication required.', ROUTE);
  }

  const read = await readConnectFields(request, ['pat']);
  if (!read.ok) {
    return routeErrorResponse(400, read.error, ROUTE, { field: read.field });
  }
  const contentType = request.headers.get('content-type');
  const isJson = contentType !== null && contentType.includes('application/json');
  const fields = isJson
    ? read.fields
    : Object.fromEntries(Object.entries(read.fields).filter(([, value]) => value !== null));
  const parsed = HashnodePublicationsBodySchema.safeParse(fields);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return routeErrorResponse(400, issue?.message ?? 'Invalid Hashnode token payload.', ROUTE, {
      field: typeof issue?.path[0] === 'string' ? issue.path[0] : 'pat',
      code: ERROR_CODES.VALIDATION_FAILED,
    });
  }
  const pat = parsed.data.pat.trim();
  if (!isFilled(pat)) {
    return routeErrorResponse(400, 'Hashnode Personal Access Token is required.', ROUTE, {
      field: 'pat',
      code: ERROR_CODES.VALIDATION_FAILED,
    });
  }

  try {
    const list = await listHashnodePublications(pat);
    return NextResponse.json({
      success: true,
      publications: list.publications.map(publicationSummaryOf),
    });
  } catch (error) {
    await reportProfileFetchFailed('hashnode', 'connect', error, auth.userId);
    const failure = hashnodeConnectFailure(error);
    return routeErrorResponse(failure.status, errorMessage(failure.code), ROUTE, {
      cause: error,
      code: failure.code,
      metadata: { userId: auth.userId },
    });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
