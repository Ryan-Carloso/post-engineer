import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { firstIssue } from '@/lib/contracts/zod-issues';
import { CreatePersonaSkillBodySchema, ListPersonaSkillsQuerySchema } from '@/lib/contracts/persona-skills';
import {
  checkPersonaScope,
  personaNotFound,
  personaRouteSession,
  personaValidationError,
} from '@/lib/persona-route-auth';
import { readJsonObject } from '@/lib/persona-request-body';
import { createPersonaSkill, listPersonaSkills } from '@/lib/persona-skills-store';
import { skillStoreFailure } from '@/lib/persona-skills-route';

const GET_ROUTE = 'GET /api/persona/skills';
const POST_ROUTE = 'POST /api/persona/skills';
const BODY_MAX_BYTES = 48 * 1024;

async function getHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, GET_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.personaSkills), auth.userId);
  if (limited) return limited;
  const query = ListPersonaSkillsQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return personaValidationError(GET_ROUTE, firstIssue(query.error, ''), 'personaId');
  const personaId = checkPersonaScope(auth.personaIds, query.data.personaId, GET_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const supabase = createSupabaseServiceClient();
  try {
    const skills = await listPersonaSkills(supabase, auth.userId, personaId);
    if (skills === null) return personaNotFound(GET_ROUTE);
    return NextResponse.json({ success: true, skills });
  } catch (error) {
    return skillStoreFailure(GET_ROUTE, error);
  }
}

async function postHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, POST_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  const raw = await readJsonObject(request, POST_ROUTE, BODY_MAX_BYTES);
  if (raw instanceof NextResponse) return raw;
  const body = CreatePersonaSkillBodySchema.safeParse(raw);
  if (!body.success) return personaValidationError(POST_ROUTE, firstIssue(body.error, 'body'), 'body');
  const personaId = checkPersonaScope(auth.personaIds, body.data.personaId, POST_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const supabase = createSupabaseServiceClient();
  try {
    const skill = await createPersonaSkill(supabase, auth.userId, personaId, body.data.slug, body.data.markdown);
    return NextResponse.json({ success: true, skill }, { status: 201 });
  } catch (error) {
    return skillStoreFailure(POST_ROUTE, error);
  }
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting(POST_ROUTE, postHandler, { getUserId: resolveReportingUserId });
