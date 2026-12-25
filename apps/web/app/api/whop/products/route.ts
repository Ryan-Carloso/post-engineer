import { NextResponse } from 'next/server';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { parseWhopBody, personaIdSchema, scopedPersona, whopCaller, whopErrorResponse, whopService } from '@/lib/whop/whop-route';
import { CreateProductBodySchema } from '@/lib/whop/whop-schemas';

const GET_ROUTE = 'GET /api/whop/products';
const POST_ROUTE = 'POST /api/whop/products';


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
  const body = await parseWhopBody(request, CreateProductBodySchema, POST_ROUTE);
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
