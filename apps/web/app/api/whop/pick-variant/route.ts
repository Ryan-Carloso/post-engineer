import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { WhopStore } from '@/lib/whop/whop-store';
import { parseWhopBody, personaIdSchema, whopErrorResponse, whopService } from '@/lib/whop/whop-route';

const ROUTE = 'POST /api/whop/pick-variant';
const BodySchema = z
  .object({
    personaId: personaIdSchema,
    variantId: z.string().regex(/^plan_[A-Za-z0-9]+$/),
    productId: z.string().min(1).max(100).optional(),
  })
  .strict();

async function postHandler(request: Request): Promise<NextResponse> {
  const session = await requireWebSession(request);
  if (session.error || !session.auth) return session.error ?? NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 });
  const auth = session.auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.whopPickVariant, auth.userId);
  if (limited) return limited;
  const body = await parseWhopBody(request, BodySchema, ROUTE);
  if (body instanceof NextResponse) return body;
  try {
    await whopService().requireConnection(auth.userId, body.personaId);
    await new WhopStore().pickVariant(body.personaId, body.variantId, body.productId ?? null);
    return NextResponse.json({ success: true, pickedVariantId: body.variantId });
  } catch (error) {
    return whopErrorResponse(error, ROUTE);
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
