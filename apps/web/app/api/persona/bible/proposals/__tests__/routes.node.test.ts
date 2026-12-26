import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn(async () => null) };
});
vi.mock('@/lib/posthog-server', () => ({
  getPostHogServer: vi.fn(() => ({ capture: vi.fn(), captureAs: vi.fn(), captureException: vi.fn(), captureExceptionAs: vi.fn() })),
}));
vi.mock('@/lib/persona-bible-proposals', () => ({
  approveProposal: vi.fn(),
  rejectProposal: vi.fn(),
  listProposalViews: vi.fn(),
  proposeBibleChange: vi.fn(),
}));

import { GET, POST } from '../route';
import { POST as APPROVE } from '../[id]/approve/route';
import { POST as REJECT } from '../[id]/reject/route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS, RATE_LIMITS } from '@/lib/rate-limit';
import { approveProposal, listProposalViews, proposeBibleChange, rejectProposal } from '@/lib/persona-bible-proposals';
import { ListPersonaBibleProposalsResponseSchema, PersonaBibleProposalResponseSchema, type PersonaBibleProposal } from '@/lib/contracts/persona-bible';

const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const PROPOSAL_ID = '44444444-4444-4444-8444-444444444444';
const TEST_ID = '33333333-3333-4333-8333-333333333333';
const PROPOSAL: PersonaBibleProposal = {
  id: PROPOSAL_ID,
  personaId: PERSONA,
  experimentId: TEST_ID,
  layer: 'core',
  status: 'pending',
  reason: `A/B test ${TEST_ID}: "Question" won (clear)`,
  decidedBy: null,
  appliedVersion: null,
  createdAt: '2026-12-11T00:00:00Z',
  decidedAt: null,
  fields: [{ field: 'summary', layer: 'core', before: 'Ana teaches money', after: 'Ana asks questions' }],
  test: { id: TEST_ID, hypothesis: 'Questions win', label: 'clear', winner: 'Question', pairs: 10, postsA: 10, postsB: 10, difference: 6.5 },
};
const BODY = { personaId: PERSONA, experimentId: TEST_ID, changes: { summary: 'Ana asks questions' } };

function authAs(auth: { isApiKey?: boolean; isOAuth?: boolean } = {}): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: USER, accessToken: 't', ...auth }, error: null } as never);
}

function propose(body: unknown): Promise<Response> {
  return POST(new Request('http://localhost/api/persona/bible/proposals', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
}

function decide(handler: typeof APPROVE, action: string, id = PROPOSAL_ID): Promise<Response> {
  return handler(new Request(`http://localhost/api/persona/bible/proposals/${id}/${action}`, { method: 'POST' }), { params: Promise.resolve({ id }) });
}

async function body(response: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await response.json();
  if (typeof parsed !== 'object' || parsed === null) throw new Error('expected a JSON object');
  return { ...parsed };
}

beforeEach(() => {
  vi.clearAllMocks();
  authAs();
});

describe('POST /api/persona/bible/proposals', () => {
  it('saves a proposal for an agent and answers 201 with it', async () => {
    authAs({ isApiKey: true });
    vi.mocked(proposeBibleChange).mockResolvedValue({ kind: 'proposed', proposal: PROPOSAL });
    const response = await propose(BODY);
    expect(response.status).toBe(201);
    expect(PersonaBibleProposalResponseSchema.parse(await response.json()).proposal).toEqual(PROPOSAL);
    expect(proposeBibleChange).toHaveBeenCalledWith(expect.anything(), USER, BODY);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), CALLER_RATE_LIMITS.personaBibleProposal.machine, USER);
  });

  it('refuses an invalid body before any work', async () => {
    for (const bad of [{ ...BODY, extra: 1 }, { ...BODY, changes: {} }, { ...BODY, experimentId: 'x' }, { ...BODY, changes: { version: 1 } }]) {
      expect((await propose(bad)).status).toBe(400);
    }
    expect(proposeBibleChange).not.toHaveBeenCalled();
  });

  it('lets an API key propose for any persona of its owner', async () => {
    authAs({ isApiKey: true });
    vi.mocked(proposeBibleChange).mockResolvedValue({ kind: 'proposed', proposal: PROPOSAL });
    expect((await propose(BODY)).status).toBe(201);
    expect(proposeBibleChange).toHaveBeenCalledWith(expect.anything(), USER, BODY);
  });

  it('maps the refusals', async () => {
    vi.mocked(proposeBibleChange).mockResolvedValueOnce({ kind: 'persona_not_found' });
    expect((await propose(BODY)).status).toBe(404);
    vi.mocked(proposeBibleChange).mockResolvedValueOnce({ kind: 'test_used' });
    const used = await propose(BODY);
    expect(used.status).toBe(409);
    expect(await body(used)).toMatchObject({ code: 'PERSONA_BIBLE_PROPOSAL_TEST_USED' });
    vi.mocked(proposeBibleChange).mockResolvedValueOnce({ kind: 'invalid', field: 'experimentId', message: 'not clear' });
    const invalid = await propose(BODY);
    expect(invalid.status).toBe(400);
    expect(await body(invalid)).toMatchObject({ field: 'experimentId', error: 'not clear' });
    vi.mocked(proposeBibleChange).mockRejectedValueOnce(new Error('db down'));
    expect((await propose(BODY)).status).toBe(500);
  });
});

describe('GET /api/persona/bible/proposals', () => {
  it('lists the pending proposals for the owner', async () => {
    vi.mocked(listProposalViews).mockResolvedValue([PROPOSAL]);
    const response = await GET(new Request(`http://localhost/api/persona/bible/proposals?personaId=${PERSONA}`));
    expect(response.status).toBe(200);
    expect(ListPersonaBibleProposalsResponseSchema.parse(await response.json()).proposals).toEqual([PROPOSAL]);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), CALLER_RATE_LIMITS.personaBible.browser, USER);
  });

  it('refuses machine callers, a bad query and an unknown persona', async () => {
    authAs({ isApiKey: true });
    expect((await GET(new Request(`http://localhost/api/persona/bible/proposals?personaId=${PERSONA}`))).status).toBe(403);
    authAs();
    expect((await GET(new Request('http://localhost/api/persona/bible/proposals?personaId=x'))).status).toBe(400);
    expect((await GET(new Request(`http://localhost/api/persona/bible/proposals?personaId=${PERSONA}&x=1`))).status).toBe(400);
    vi.mocked(listProposalViews).mockResolvedValueOnce(null);
    expect((await GET(new Request(`http://localhost/api/persona/bible/proposals?personaId=${PERSONA}`))).status).toBe(404);
    vi.mocked(listProposalViews).mockRejectedValueOnce(new Error('down'));
    expect((await GET(new Request(`http://localhost/api/persona/bible/proposals?personaId=${PERSONA}`))).status).toBe(500);
  });
});

describe('POST /api/persona/bible/proposals/[id]/approve and reject', () => {
  it('approves and rejects for the owner', async () => {
    vi.mocked(approveProposal).mockResolvedValue({ kind: 'decided', proposal: { ...PROPOSAL, status: 'applied', decidedBy: 'owner', appliedVersion: 4 } });
    const approved = await decide(APPROVE, 'approve');
    expect(approved.status).toBe(200);
    expect(await body(approved)).toMatchObject({ proposal: { status: 'applied', decidedBy: 'owner' } });
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.personaWrite, USER);
    vi.mocked(rejectProposal).mockResolvedValue({ kind: 'decided', proposal: { ...PROPOSAL, status: 'rejected', decidedBy: 'owner' } });
    expect(await body(await decide(REJECT, 'reject'))).toMatchObject({ proposal: { status: 'rejected' } });
    expect(rejectProposal).toHaveBeenCalledWith(expect.anything(), USER, PROPOSAL_ID);
  });

  it('refuses an API key and an OAuth app', async () => {
    for (const machine of [{ isApiKey: true }, { isOAuth: true }]) {
      authAs(machine);
      expect(await body(await decide(APPROVE, 'approve'))).toMatchObject({ code: 'BROWSER_SESSION_REQUIRED' });
      expect((await decide(REJECT, 'reject')).status).toBe(403);
    }
    expect(approveProposal).not.toHaveBeenCalled();
    expect(rejectProposal).not.toHaveBeenCalled();
  });

  it('maps every refusal', async () => {
    expect((await decide(APPROVE, 'approve', 'nope')).status).toBe(400);
    const cases = [
      [{ kind: 'not_found' }, 404, 'PERSONA_BIBLE_PROPOSAL_NOT_FOUND'],
      [{ kind: 'already_decided' }, 409, 'PERSONA_BIBLE_PROPOSAL_DECIDED'],
      [{ kind: 'bible_changed' }, 409, 'PERSONA_BIBLE_CHANGED'],
      [{ kind: 'invalid', message: 'bible: at most 16384 bytes' }, 400, 'VALIDATION_FAILED'],
    ] as const;
    for (const [result, status, code] of cases) {
      vi.mocked(approveProposal).mockResolvedValueOnce(result);
      const response = await decide(APPROVE, 'approve');
      expect(response.status).toBe(status);
      expect(await body(response)).toMatchObject({ code });
    }
    vi.mocked(rejectProposal).mockRejectedValueOnce(new Error('down'));
    expect((await decide(REJECT, 'reject')).status).toBe(500);
  });
});
