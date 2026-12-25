import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { parseWhopBody, personaIdSchema, scopedPersona, whopCaller, whopErrorResponse, whopService } from '@/lib/whop/whop-route';

const GET_ROUTE = 'GET /api/whop/products';
const POST_ROUTE = 'POST /api/whop/products';

const VariantSchema = z
  .object({
    title: z.string().min(1).max(80).optional(),
    currency: z.string().regex(/^[a-z]{3}$/),
    initialPrice: z.string().regex(/^\d+(?:\.\d{1,2})?$/),
    renewalPrice: z.string().regex(/^\d+(?:\.\d{1,2})?$/).optional(),
    billingPeriodDays: z.number().int().min(1).max(1095).optional(),
    trialPeriodDays: z.number().int().min(0).max(365).optional(),
  })
  .strict();

const BodySchema = z
  .object({
    personaId: personaIdSchema,
    title: z.string().min(1).max(80),
    description: z.string().max(1500).optional(),
    variants: z.array(VariantSchema).min(1).max(10),
  })
  .strict();

async function getHandler(request: Request): Promise<NextResponse> {
  const auth = await whopCaller(request, GET_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.whopProductRead, auth.userId);
  if (limited) return limited;
  const parsed = personaIdSchema.safeParse(new URL(request.url).searchParams.get('personaId'));
  if (!parsed.success) return NextResponse.json({ success: false, error: 'personaId is required.' }, { status: 400 });
  const personaId = scopedPersona(auth, parsed.data, GET_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    return NextResponse.json({ success: true, ...(await whopService().listProducts(auth.userId, personaId)) });
  } catch (error) {
    return whopErrorResponse(error, GET_ROUTE);
  }
}

async function postHandler(request: Request): Promise<NextResponse> {
  const auth = await whopCaller(request, POST_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.whopProductCreate, auth.userId);
  if (limited) return limited;
  const body = await parseWhopBody(request, BodySchema, POST_ROUTE);
  if (body instanceof NextResponse) return body;
  const personaId = scopedPersona(auth, body.personaId, POST_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    const created = await whopService().createProduct({
      ownerId: auth.userId,
      personaId,
      title: body.title,
      description: body.description,
      variants: body.variants,
      createdByKeyId: auth.keyId,
    });
    return NextResponse.json({ success: true, ...created }, { status: 201 });
  } catch (error) {
    return whopErrorResponse(error, POST_ROUTE);
  }
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting(POST_ROUTE, postHandler, { getUserId: resolveReportingUserId });
