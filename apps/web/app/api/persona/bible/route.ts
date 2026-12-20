import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { parsePersonaIdQuery } from '@/lib/contracts/personas';
import {
  checkPersonaScope,
  isMachineCaller,
  personaRouteSession,
  personaValidationError,
} from '@/lib/persona-route-auth';
import {
  PERSONA_BIBLE_MAX_BYTES,
  PersonaBibleReasonSchema,
  isPersonaBibleEmpty,
  parsePersonaBibleValue,
  type PersonaBible,
  type PersonaBibleAuthor,
} from '@/lib/contracts/persona-bible';
import { readBoundedText } from '@/lib/oauth/dcr-limits';
import { loadPersonaBible } from '@/lib/persona-bible-store';
import { savePersonaBibleVersion } from '@/lib/persona-bible-versions-store';
import { refuseAgentBibleWriteOnRealPerson } from '@/lib/real-person-gate';

const GET_ROUTE = 'GET /api/persona/bible';
const PUT_ROUTE = 'PUT /api/persona/bible';
const BODY_MAX_BYTES = PERSONA_BIBLE_MAX_BYTES + 1024;

interface Caller {
  userId: string;
  supabase: SupabaseClient;
  personaIds: string[] | null;
  author: PersonaBibleAuthor;
}

const validationError = personaValidationError;

async function authenticate(request: Request, route: string, write: boolean): Promise<Caller | NextResponse> {
  const auth = await personaRouteSession(request, route);
  if (auth instanceof NextResponse) return auth;
  const profile = write ? RATE_LIMITS.personaWrite : profileForCaller(auth, CALLER_RATE_LIMITS.personaBible);
  const limited = await applyRateLimit(request, profile, auth.userId);
  if (limited) return limited;
  const machine = isMachineCaller(auth);
  const supabase = machine ? createSupabaseServiceClient() : await createSupabaseServerClient();
  return { userId: auth.userId, supabase, personaIds: auth.personaIds ?? null, author: machine ? 'agent' : 'owner' };
}

function checkPersonaId(caller: Caller, personaId: unknown, route: string): string | NextResponse {
  return checkPersonaScope(caller.personaIds, personaId, route);
}

async function getHandler(request: Request): Promise<NextResponse> {
  const caller = await authenticate(request, GET_ROUTE, false);
  if (caller instanceof NextResponse) return caller;
  const query = parsePersonaIdQuery(request.url);
  if (!query.ok) return validationError(GET_ROUTE, query.error, 'personaId');
  const personaId = checkPersonaId(caller, query.query.personaId, GET_ROUTE);
  if (personaId instanceof NextResponse) return personaId;

  const loaded = await loadPersonaBible(caller.supabase, caller.userId, personaId, GET_ROUTE);
  if (loaded instanceof NextResponse) return loaded;
  return NextResponse.json({ success: true, bible: loaded.bible, bibleUpdatedAt: loaded.bibleUpdatedAt });
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

type ParsedPutBody = { personaId: unknown; bible: PersonaBible | null; reason: string | null };

const PUT_FIELDS = ['personaId', 'bible', 'reason'];

function parseReason(value: unknown): string | null | NextResponse {
  if (value === undefined) return null;
  const parsed = PersonaBibleReasonSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  return validationError(PUT_ROUTE, `reason: ${parsed.error.issues[0]?.message ?? 'invalid'}`, 'reason');
}

async function parsePutBody(request: Request): Promise<ParsedPutBody | NextResponse> {
  const text = await readBoundedText(request, BODY_MAX_BYTES);
  if (!text.ok) return validationError(PUT_ROUTE, `body: at most ${BODY_MAX_BYTES} bytes`, 'body');
  let body: unknown;
  try {
    body = JSON.parse(text.text);
  } catch {
    return validationError(PUT_ROUTE, 'Request body must be valid JSON.', 'body');
  }
  const fields = recordOf(body);
  if (fields === null) return validationError(PUT_ROUTE, 'Request body must be a JSON object.', 'body');
  if (Object.keys(fields).some((key) => !PUT_FIELDS.includes(key))) {
    return validationError(PUT_ROUTE, 'body: unknown field', 'body');
  }
  if (fields.bible === undefined) return validationError(PUT_ROUTE, 'bible: required (send null to clear it)', 'bible');
  const reason = parseReason(fields.reason);
  if (reason instanceof NextResponse) return reason;
  const parsed = fields.bible === null ? null : parsePersonaBibleValue(fields.bible, 'bible');
  if (parsed !== null && !parsed.ok) return validationError(PUT_ROUTE, parsed.error, 'bible');
  const bible = parsed === null || isPersonaBibleEmpty(parsed.value) ? null : parsed.value;
  if (bible === null && reason !== null) {
    return validationError(PUT_ROUTE, 'reason: only a saved bible takes a reason; clearing keeps no version', 'reason');
  }
  return { personaId: fields.personaId, bible, reason };
}

async function putHandler(request: Request): Promise<NextResponse> {
  const caller = await authenticate(request, PUT_ROUTE, true);
  if (caller instanceof NextResponse) return caller;
  const body = await parsePutBody(request);
  if (body instanceof NextResponse) return body;
  const personaId = checkPersonaId(caller, body.personaId, PUT_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  if (caller.author === 'agent') {
    const refused = await refuseAgentBibleWriteOnRealPerson(caller.userId, personaId, PUT_ROUTE);
    if (refused) return refused;
  }

  const saved = await savePersonaBibleVersion(
    { personaId, userId: caller.userId, bible: body.bible, author: caller.author, reason: body.reason, restoredFrom: null },
    PUT_ROUTE,
  );
  if (saved instanceof NextResponse) return saved;
  return NextResponse.json({ success: true, bible: body.bible, bibleUpdatedAt: saved.bibleUpdatedAt, version: saved.version });
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const PUT = withApiErrorReporting(PUT_ROUTE, putHandler, { getUserId: resolveReportingUserId });
