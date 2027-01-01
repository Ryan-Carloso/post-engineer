import { NextResponse } from 'next/server';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import {
  CreateUserPromptBodySchema,
  legacyPromptKind,
  promptSlugCandidate,
  promptSlugFromTitle,
} from '@/lib/contracts/prompts';
import { filterPromptSummaries, searchTerms, type PromptListFilter } from '@/lib/prompt-search';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { createUserPrompt, listOwnPromptSlugs, listOwnUserPrompts, listPublicUserPrompts } from '@/lib/user-prompts';
import { listPromptIdsForPersona } from '@/lib/persona-prompts';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { currentUserPromptVersion } from '@/lib/prompt-versions';
import {
  promptDetailBody,
  promptLimitReached,
  promptSummaryBody,
  readJsonBody,
  readListFilter,
  requireAuthor,
  resolvePromptCaller,
  slugTaken,
  storeFailure,
  type PromptCaller,
} from '@/lib/user-prompts-http';

const GET_ROUTE = 'GET /api/prompts';
const POST_ROUTE = 'POST /api/prompts';

async function listPersonaPrompts(
  db: ReturnType<typeof createSupabaseServiceClient>,
  caller: PromptCaller,
  filter: PromptListFilter,
  personaId: string,
): Promise<NextResponse> {
  const ownerId = caller.userId;
  if (ownerId === null) {
    return apiErrorResponse(401, 'Unauthorized.', { route: GET_ROUTE });
  }
  if (caller.access !== 'manage' || filter.source === 'community') {
    return NextResponse.json({ success: true, prompts: [] });
  }
  const terms = searchTerms(filter.q);
  const linkedIds = await listPromptIdsForPersona(db, personaId);
  const linked = await listOwnUserPrompts(db, ownerId, terms, filter.kind, linkedIds);
  return NextResponse.json({
    success: true,
    prompts: filterPromptSummaries(linked.map((row) => promptSummaryBody(row, 'own')), filter),
  });
}

async function getHandler(request: Request): Promise<NextResponse> {
  const caller = await resolvePromptCaller(request, GET_ROUTE, RATE_LIMITS.promptsRead, { allowAnonymous: true });
  if (caller instanceof NextResponse) return caller;
  const parsed = readListFilter(request, GET_ROUTE);
  if (!parsed.ok) return parsed.response;
  const { filter, personaId } = parsed;
  try {
    const db = createSupabaseServiceClient();
    const { source, kind } = filter;
    if (personaId !== undefined) {
      return await listPersonaPrompts(db, caller, filter, personaId);
    }
    const terms = searchTerms(filter.q);
    const reader = caller.access === 'public' ? null : caller.userId;
    const wantsOwn = source === undefined || source === 'own';
    const wantsCommunity = source === undefined || source === 'community';
    const own = !wantsOwn || reader === null ? [] : await listOwnUserPrompts(db, reader, terms, kind);
    const publicPrompts = wantsCommunity ? await listPublicUserPrompts(db, terms, kind) : [];
    const slugOwner = wantsCommunity ? reader : null;
    const ownSlugs =
      slugOwner === null
        ? []
        : wantsOwn && terms.length === 0 && kind === undefined
          ? own.map((row) => row.slug)
          : await listOwnPromptSlugs(db, slugOwner);
    const taken = new Set(ownSlugs);
    const community = publicPrompts
      .filter((row) => (reader === null || row.owner_id !== reader) && !taken.has(row.slug))
      .map((row) => promptSummaryBody(row, 'community'));
    return NextResponse.json({
      success: true,
      prompts: filterPromptSummaries(
        [...own.map((row) => promptSummaryBody(row, 'own')), ...community],
        filter,
      ),
    });
  } catch (error) {
    return storeFailure(GET_ROUTE, error);
  }
}

async function postHandler(request: Request): Promise<NextResponse> {
  const caller = await resolvePromptCaller(request, POST_ROUTE, RATE_LIMITS.promptsWrite, { allowAnonymous: false });
  if (caller instanceof NextResponse) return caller;
  const owner = requireAuthor(caller, POST_ROUTE);
  if (owner instanceof NextResponse) return owner;
  const parsed = await readJsonBody(request, CreateUserPromptBodySchema, POST_ROUTE);
  if (!parsed.ok) return parsed.response;
  const { title, prompt, visibility } = parsed.body;
  const kind = legacyPromptKind(parsed.body.kind);
  const base = promptSlugFromTitle(title);
  if (base === null) {
    return apiErrorResponse(400, 'title: The title must carry at least one letter or digit to name the prompt.', {
      route: POST_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'title',
    });
  }
  try {
    const db = createSupabaseServiceClient();
    const wantedVisibility = visibility ?? 'private';
    for (let attempt = 1; attempt <= 100; attempt += 1) {
      const slug = promptSlugCandidate(base, attempt);
      const outcome = await createUserPrompt(db, owner.userId, {
        slug,
        title,
        prompt,
        kind,
        visibility: wantedVisibility,
      });
      if (outcome.kind === 'saved') {
        const version = await currentUserPromptVersion(db, outcome.row.id);
        return NextResponse.json({ success: true, prompt: promptDetailBody(outcome.row, 'own', version) }, { status: 201 });
      }
      if (outcome.kind === 'limit_reached') return promptLimitReached(POST_ROUTE, outcome.limit);
    }
    return slugTaken(POST_ROUTE);
  } catch (error) {
    return storeFailure(POST_ROUTE, error);
  }
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, {
  reportSuccess: false,
  getUserId: resolveReportingUserId,
});
export const POST = withApiErrorReporting(POST_ROUTE, postHandler, { getUserId: resolveReportingUserId });
