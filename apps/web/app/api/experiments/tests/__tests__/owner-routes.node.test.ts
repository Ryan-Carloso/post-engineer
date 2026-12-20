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
vi.mock('@/lib/experiments/ab-tests-store', () => ({
  listPersonaTests: vi.fn(),
  queueTest: vi.fn(),
  loadTest: vi.fn(),
  stopTest: vi.fn(),
  decideTest: vi.fn(),
}));

import { POST as QUEUE } from '../route';
import { POST as APPROVE } from '../[id]/approve/route';
import { POST as REJECT } from '../[id]/reject/route';
import { POST as STOP } from '../[id]/stop/route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS } from '@/lib/rate-limit';
import { decideTest, loadTest, queueTest, stopTest } from '@/lib/experiments/ab-tests-store';
import { ExperimentTestSchema, type ExperimentTest } from '@/lib/contracts/experiment-tests';

const USER_ID = 'user-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const TEST_ID = '33333333-3333-4333-8333-333333333333';
const AWAITING: ExperimentTest = ExperimentTestSchema.parse({
  id: TEST_ID,
  personaId: PERSONA_ID,
  provider: 'youtube',
  accountId: 'UC-ana',
  variable: 'hook',
  metric: 'retention',
  hypothesis: 'A question hook keeps viewers longer',
  variantA: { name: 'Question', description: 'Open with a question' },
  variantB: { name: 'Statement', description: 'Open with a statement' },
  thumbnailTag: null,
  targetPerVariant: 10,
  status: 'awaiting_owner',
  stoppedBy: null,
  queuePosition: 4,
  createdAt: '2026-12-01T00:00:00Z',
  startedAt: null,
  endedAt: null,
  result: null,
});
const RUNNING: ExperimentTest = { ...AWAITING, status: 'running', startedAt: '2026-12-02T00:00:00Z' };
const QUEUE_BODY = {
  personaId: PERSONA_ID,
  accountId: 'UC-ana',
  variable: 'hook',
  hypothesis: 'A question hook keeps viewers longer',
  variantA: { name: 'Question', description: 'Open with a question' },
  variantB: { name: 'Statement', description: 'Open with a statement' },
  targetPerVariant: 10,
};

function authAs(auth: { isApiKey?: boolean; isOAuth?: boolean; personaIds?: string[] | null } = {}): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: USER_ID, accessToken: 't', ...auth }, error: null } as never);
}

function decide(handler: typeof APPROVE, action: string, id = TEST_ID): Promise<Response> {
  return handler(new Request(`http://localhost/api/experiments/tests/${id}/${action}`, { method: 'POST' }), { params: Promise.resolve({ id }) });
}

function queue(): Promise<Response> {
  return QUEUE(
    new Request('http://localhost/api/experiments/tests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(QUEUE_BODY),
    }),
  );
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

describe('POST /api/experiments/tests/[id]/approve and reject', () => {
  it('approves a test awaiting the owner', async () => {
    vi.mocked(decideTest).mockResolvedValue({ kind: 'decided', test: RUNNING });
    const response = await decide(APPROVE, 'approve');
    expect(response.status).toBe(200);
    expect(ExperimentTestSchema.parse((await body(response)).test)).toEqual(RUNNING);
    expect(decideTest).toHaveBeenCalledWith(expect.anything(), USER_ID, TEST_ID, true);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), CALLER_RATE_LIMITS.experimentTestWrite.browser, USER_ID);
  });

  it('rejects a test awaiting the owner', async () => {
    const stopped: ExperimentTest = { ...AWAITING, status: 'stopped', stoppedBy: 'owner', endedAt: '2026-12-02T00:00:00Z' };
    vi.mocked(decideTest).mockResolvedValue({ kind: 'decided', test: stopped });
    const response = await decide(REJECT, 'reject');
    expect(response.status).toBe(200);
    expect(decideTest).toHaveBeenCalledWith(expect.anything(), USER_ID, TEST_ID, false);
  });

  it('refuses an API key and an OAuth app', async () => {
    for (const machine of [{ isApiKey: true }, { isOAuth: true }]) {
      authAs(machine);
      for (const [handler, action] of [[APPROVE, 'approve'], [REJECT, 'reject']] as const) {
        const response = await decide(handler, action);
        expect(response.status).toBe(403);
        expect(await body(response)).toMatchObject({ code: 'BROWSER_SESSION_REQUIRED' });
      }
    }
    expect(decideTest).not.toHaveBeenCalled();
  });

  it('refuses an id that is not a UUID', async () => {
    expect((await decide(APPROVE, 'approve', 'nope')).status).toBe(400);
    expect(decideTest).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown test and 409 for a test that is not awaiting the owner', async () => {
    vi.mocked(decideTest).mockResolvedValueOnce({ kind: 'not_found' });
    expect(await body(await decide(APPROVE, 'approve'))).toMatchObject({ code: 'EXPERIMENT_NOT_FOUND' });
    vi.mocked(decideTest).mockResolvedValueOnce({ kind: 'not_awaiting' });
    const conflict = await decide(REJECT, 'reject');
    expect(conflict.status).toBe(409);
    expect(await body(conflict)).toMatchObject({ code: 'EXPERIMENT_NOT_AWAITING_OWNER' });
  });

  it('answers 500 when the decision fails', async () => {
    vi.mocked(decideTest).mockRejectedValue(new Error('db down'));
    expect((await decide(APPROVE, 'approve')).status).toBe(500);
  });
});

describe('queueing a test of a real-person persona', () => {
  it('keeps an agent test awaiting the owner', async () => {
    authAs({ isApiKey: true, personaIds: null });
    vi.mocked(queueTest).mockResolvedValue({ kind: 'queued', test: AWAITING });
    const response = await queue();
    expect(response.status).toBe(201);
    expect(await body(response)).toMatchObject({ test: { status: 'awaiting_owner' } });
    expect(decideTest).not.toHaveBeenCalled();
  });

  it('approves the test the owner queued in the same request', async () => {
    vi.mocked(queueTest).mockResolvedValue({ kind: 'queued', test: AWAITING });
    vi.mocked(decideTest).mockResolvedValue({ kind: 'decided', test: RUNNING });
    const response = await queue();
    expect(response.status).toBe(201);
    expect(await body(response)).toMatchObject({ test: { status: 'running' } });
    expect(decideTest).toHaveBeenCalledWith(expect.anything(), USER_ID, TEST_ID, true);
  });

  it('fails loudly when the owner approval of the own test does not apply', async () => {
    vi.mocked(queueTest).mockResolvedValue({ kind: 'queued', test: AWAITING });
    vi.mocked(decideTest).mockResolvedValue({ kind: 'not_awaiting' });
    expect((await queue()).status).toBe(500);
  });
});

describe('stopping a running test of a real-person persona', () => {
  it('answers 403 when an agent tries it', async () => {
    authAs({ isApiKey: true, personaIds: null });
    vi.mocked(loadTest).mockResolvedValue(RUNNING);
    vi.mocked(stopTest).mockResolvedValue({ kind: 'owner_only' });
    const response = await STOP(new Request(`http://localhost/api/experiments/tests/${TEST_ID}/stop`, { method: 'POST' }), {
      params: Promise.resolve({ id: TEST_ID }),
    });
    expect(response.status).toBe(403);
    expect(await body(response)).toMatchObject({ code: 'REAL_PERSON_OWNER_ONLY' });
    expect(stopTest).toHaveBeenCalledWith(expect.anything(), USER_ID, TEST_ID, 'agent');
  });
});
