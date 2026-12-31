import { NextResponse } from 'next/server';
import { requireWebSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { parseConnectFields } from '@/lib/connect-fields';
import { HashnodeConnectBodySchema } from '@/lib/contracts/accounts';
import { reportProfileFetchFailed, reportProfileFetched } from '@/lib/account-profile-telemetry';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { upsertSocialAccount } from '@/lib/social-accounts';
import {
  hashnodePublicationMetadataOf,
  hashnodePublicationNameOf,
  listHashnodePublications,
  resolveHashnodePublication,
  type HashnodePublication,
  type HashnodeUser,
} from '@/lib/hashnode';
import { hashnodeConnectErrorResponse } from '@/lib/hashnode-connect-errors';

const ROUTE = 'POST /api/hashnode-connect';

async function resolveSelectedPublication(
  pat: string,
  selector: string | undefined,
): Promise<{ user: HashnodeUser; publication: HashnodePublication } | { status: number; code: string; message: string }> {
  if (selector !== undefined) {
    return resolveHashnodePublication(pat, selector);
  }
  const list = await listHashnodePublications(pat);
  if (list.publications.length === 0) {
    return {
      status: 422,
      code: ERROR_CODES.HASHNODE_NO_PUBLICATIONS,
      message: errorMessage(ERROR_CODES.HASHNODE_NO_PUBLICATIONS),
    };
  }
  if (list.publications.length > 1) {
    return {
      status: 422,
      code: ERROR_CODES.HASHNODE_PUBLICATION_REQUIRED,
      message: errorMessage(ERROR_CODES.HASHNODE_PUBLICATION_REQUIRED),
    };
  }
  const only = list.publications[0];
  if (only === undefined) {
    return {
      status: 422,
      code: ERROR_CODES.HASHNODE_NO_PUBLICATIONS,
      message: errorMessage(ERROR_CODES.HASHNODE_NO_PUBLICATIONS),
    };
  }
  return { user: list.user, publication: only };
}

function isSelectionFailure(
  selection: { user: HashnodeUser; publication: HashnodePublication } | { status: number; code: string; message: string },
): selection is { status: number; code: string; message: string } {
  return 'code' in selection;
}

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.hashnodeConnect);
  if (limited) return limited;

  const { auth, error: authError } = await requireWebSession(request, { confirmSession: true });
  if (authError || !auth) {
    return authError ?? routeErrorResponse(401, 'Authentication required.', ROUTE);
  }

  const read = await parseConnectFields(request, ['pat', 'publication', 'publicationId', 'publicationHost']);
  if (!read.ok) {
    return routeErrorResponse(400, read.error, ROUTE, { field: read.field });
  }
  const contentType = request.headers.get('content-type');
  const isJson = contentType !== null && contentType.includes('application/json');
  const fields = isJson
    ? read.fields
    : Object.fromEntries(Object.entries(read.fields).filter(([, value]) => value !== null));
  const parsed = HashnodeConnectBodySchema.safeParse(fields);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return routeErrorResponse(400, issue?.message ?? 'Invalid Hashnode connect payload.', ROUTE, {
      field: typeof issue?.path[0] === 'string' ? issue.path[0] : 'pat',
      code: ERROR_CODES.VALIDATION_FAILED,
    });
  }
  const selectors = [parsed.data.publication, parsed.data.publicationId, parsed.data.publicationHost]
    .filter((value): value is string => value !== undefined)
    .map((value) => value.trim())
    .filter((value) => value !== '');
  if (selectors.length > 1) {
    return routeErrorResponse(400, 'Send only one publication selector.', ROUTE, {
      field: 'publication',
      code: ERROR_CODES.VALIDATION_FAILED,
    });
  }
  const selector = selectors[0];
  const pat = parsed.data.pat.trim();
  if (pat === '') {
    return routeErrorResponse(400, 'Hashnode Personal Access Token is required.', ROUTE, {
      field: 'pat',
      code: ERROR_CODES.VALIDATION_FAILED,
    });
  }

  const supabase = createSupabaseServiceClient();
  try {
    const resolved = await resolveSelectedPublication(pat, selector);
    if (isSelectionFailure(resolved)) {
      return routeErrorResponse(422, resolved.message, ROUTE, {
        code: resolved.code,
        metadata: { user_id: auth.userId },
      });
    }
    const { publication } = resolved;
    const accountName = hashnodePublicationNameOf(publication);
    const pictureUrl = publication.favicon ?? publication.author?.profilePicture ?? null;
    const record = await upsertSocialAccount(supabase, {
      userId: auth.userId,
      provider: 'hashnode',
      providerAccountId: publication.id,
      accountName,
      accountMetadata: hashnodePublicationMetadataOf(publication, new Date().toISOString()),
      tokens: { access_token: pat, token_type: 'hashnode_pat' },
    });
    reportProfileFetched('hashnode', 'connect', { accountName, pictureUrl });
    return NextResponse.json({
      success: true,
      accountId: record.id,
      publicationId: publication.id,
      publicationTitle: accountName,
      publicationUrl: publication.url,
      publicationHost: publication.host,
    });
  } catch (error) {
    await reportProfileFetchFailed('hashnode', 'connect', error, auth.userId);
    return hashnodeConnectErrorResponse(error, ROUTE, auth.userId);
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
