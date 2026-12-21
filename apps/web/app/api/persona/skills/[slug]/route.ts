import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { firstIssue } from '@/lib/contracts/zod-issues';
import { GetPersonaSkillQuerySchema, PersonaSkillSlugSchema, UpdatePersonaSkillBodySchema } from '@/lib/contracts/persona-skills';
import {
  checkPersonaScope,
  personaNotFound,
  personaRouteSession,
  personaValidationError,
} from '@/lib/persona-route-auth';
import { readJsonObject } from '@/lib/persona-request-body';
import { getPersonaSkill, updatePersonaSkill } from '@/lib/persona-skills-store';
import { skillStoreFailure } from '@/lib/persona-skills-route';

const GET_ROUTE = 'GET /api/persona/skills/[slug]';
const PATCH_ROUTE = 'PATCH /api/persona/skills/[slug]';
const BODY_MAX_BYTES = 48 * 1024;

type RouteContext = { params: Promise<{ slug: string }> };

function parseSlug(value: string, route: string): string | NextResponse {
  const parsed = PersonaSkillSlugSchema.safeParse(value);
  if (!parsed.success) return personaValidationError(route, firstIssue(parsed.error, 'slug'), 'slug');
  return parsed.data;
}

async function getHandler(request: Request, context: RouteContext): Promise<NextResponse> {
  const auth = await personaRouteSession(request, GET_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.personaSkills), auth.userId);
  if (limited) return limited;
  const { slug: rawSlug } = await context.params;
  const slug = parseSlug(rawSlug, GET_ROUTE);
  if (slug instanceof NextResponse) return slug;
  const query = GetPersonaSkillQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return personaValidationError(GET_ROUTE, firstIssue(query.error, ''), 'personaId');
  const personaId = checkPersonaScope(auth.personaIds, query.data.personaId, GET_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const supabase = createSupabaseServiceClient();
  try {
    const skill = await getPersonaSkill(supabase, auth.userId, personaId, slug);
    if (skill === null) return personaNotFound(GET_ROUTE);
    return NextResponse.json({ success: true, skill });
  } catch (error) {
    return skillStoreFailure(GET_ROUTE, error);
  }
}

async function patchHandler(request: Request, context: RouteContext): Promise<NextResponse> {
  const auth = await personaRouteSession(request, PATCH_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  const { slug: rawSlug } = await context.params;
  const slug = parseSlug(rawSlug, PATCH_ROUTE);
  if (slug instanceof NextResponse) return slug;
  const raw = await readJsonObject(request, PATCH_ROUTE, BODY_MAX_BYTES);
  if (raw instanceof NextResponse) return raw;
  const body = UpdatePersonaSkillBodySchema.safeParse(raw);
  if (!body.success) return personaValidationError(PATCH_ROUTE, firstIssue(body.error, 'body'), 'body');
  const personaId = checkPersonaScope(auth.personaIds, body.data.personaId, PATCH_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const supabase = createSupabaseServiceClient();
  try {
    const skill = await updatePersonaSkill(supabase, auth.userId, personaId, slug, body.data.markdown);
    return NextResponse.json({ success: true, skill });
  } catch (error) {
    return skillStoreFailure(PATCH_ROUTE, error);
  }
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const PATCH = withApiErrorReporting(PATCH_ROUTE, patchHandler, { getUserId: resolveReportingUserId });
