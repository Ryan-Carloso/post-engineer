import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { personaIdSchema, scopedPersona, whopCaller, whopErrorResponse, whopService } from '@/lib/whop/whop-route';

const ROUTE = 'GET /api/whop/sales';
const QuerySchema = z.object({
  personaId: personaIdSchema,
  postId: z.string().uuid().optional(),
  days: z.coerce.number().int().min(1).max(90).optional(),
});

async function getHandler(request: Request): Promise<NextResponse> {
  const auth = await whopCaller(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.whopSalesRead, auth.userId);
  if (limited) return limited;
  const params = new URL(request.url).searchParams;
  const parsed = QuerySchema.safeParse({
    personaId: params.get('personaId') ?? undefined,
    postId: params.get('postId') ?? undefined,
    days: params.get('days') ?? undefined,
  });
  if (!parsed.success) return NextResponse.json({ success: false, error: 'personaId is required.' }, { status: 400 });
  const personaId = scopedPersona(auth, parsed.data.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    const status = await whopService().status(auth.userId, personaId);
    const sales = await whopService().sales({
      ownerId: auth.userId,
      personaIds: [personaId],
      postId: parsed.data.postId,
      days: parsed.data.days ?? 30,
    });
    return NextResponse.json({ success: true, connection: status, ...sales });
  } catch (error) {
    return whopErrorResponse(error, ROUTE);
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
