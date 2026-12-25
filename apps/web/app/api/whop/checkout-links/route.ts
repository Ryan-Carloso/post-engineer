import { NextResponse } from 'next/server';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { parseWhopBody, scopedPersona, whopCaller, whopErrorResponse, whopService } from '@/lib/whop/whop-route';
import { CheckoutLinkBodySchema } from '@/lib/whop/whop-schemas';

const ROUTE = 'POST /api/whop/checkout-links';

async function postHandler(request: Request): Promise<NextResponse> {
  const auth = await whopCaller(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.whopCheckoutCreate, auth.userId);
  if (limited) return limited;
  const body = await parseWhopBody(request, CheckoutLinkBodySchema, ROUTE);
  if (body instanceof NextResponse) return body;
  const personaId = scopedPersona(auth, body.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    const link = await whopService().createCheckoutLink({
      ownerId: auth.userId,
      personaId,
      postId: body.postId,
      variantId: body.variantId,
    });
    return NextResponse.json({ success: true, ...link }, { status: 201 });
  } catch (error) {
    return whopErrorResponse(error, ROUTE);
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
