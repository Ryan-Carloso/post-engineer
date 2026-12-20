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
  assignNextVariant: vi.fn(),
  loadTest: vi.fn(),
  stopTest: vi.fn(),
}));

import { GET, POST } from '../route';
import { POST as NEXT_VARIANT } from '../next-variant/route';
import { POST as STOP } from '../[id]/stop/route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS } from '@/lib/rate-limit';
import { assignNextVariant, listPersonaTests, loadTest, queueTest, stopTest } from '@/lib/experiments/ab-tests-store';
import {
  ExperimentTestSchema,
  ListExperimentTestsResponseSchema,
  NextVariantResponseSchema,
  type ExperimentTest,
} from '@/lib/contracts/experiment-tests';

const USER_ID = 'user-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA_ID = '22222222-2222-4222-8222-222222222222';
const TEST_ID = '33333333-3333-4333-8333-333333333333';
const TEST: ExperimentTest = ExperimentTestSchema.parse({
  id: TEST_ID,
  personaId: PERSONA_ID,
  provider: 'youtube',
  accountId: 'UC-ana',
  variable: 'thumbnail',
  metric: 'views_lift',
  hypothesis: 'A red X on the thumbnail lifts views',
  variantA: { name: 'Red X', description: 'Thumbnail with a red X' },
  variantB: { name: 'No X', description: 'Thumbnail without an X' },
  thumbnailTag: 'xMark',
  targetPerVariant: 10,
  status: 'running',
  stoppedBy: null,
  queuePosition: 3,
  createdAt: '2026-12-01T00:00:00Z',
  startedAt: '2026-12-01T00:00:00Z',
  endedAt: null,
  result: null,
});
const QUEUE_BODY = {
  personaId: PERSONA_ID,
  accountId: 'UC-ana',
  variable: 'thumbnail',
  hypothesis: 'A red X on the thumbnail lifts views',
  variantA: { name: 'Red X', description: 'Thumbnail with a red X' },
  variantB: { name: 'No X', description: 'Thumbnail without an X' },
  targetPerVariant: 10,
  thumbnailTag: 'xMark',
};

function authAs(auth: { isApiKey?: boolean; personaIds?: string[] | null } = {}): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: USER_ID, accessToken: 't', ...auth }, error: null } as never);
}

function jsonPost(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

function stop(id: string): Promise<Response> {
  return STOP(new Request(`http://localhost/api/experiments/tests/${id}/stop`, { method: 'POST' }), { params: Promise.resolve({ id }) });
}

async function json(response: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await response.json();
  if (typeof parsed !== 'object' || parsed === null) throw new Error('expected a JSON object');
  return { ...parsed };
}

beforeEach(() => {
  vi.clearAllMocks();
  authAs();
});

describe('GET /api/experiments/tests', () => {
  it('lists the tests of a persona', async () => {
    vi.mocked(listPersonaTests).mockResolvedValue([TEST]);
    const response = await GET(new Request(`http://localhost/api/experiments/tests?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(200);
    expect(ListExperimentTestsResponseSchema.parse(await response.json()).tests).toEqual([TEST]);
    expect(listPersonaTests).toHaveBeenCalledWith(expect.anything(), USER_ID, PERSONA_ID);
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), CALLER_RATE_LIMITS.experimentTests.browser, USER_ID);
  });

  it('refuses a missing persona and an unknown query parameter', async () => {
    expect((await GET(new Request('http://localhost/api/experiments/tests'))).status).toBe(400);
    expect((await GET(new Request(`http://localhost/api/experiments/tests?personaId=${PERSONA_ID}&x=1`))).status).toBe(400);
    expect(listPersonaTests).not.toHaveBeenCalled();
  });

  it('keeps a scoped API key to its own personas', async () => {
    authAs({ isApiKey: true, personaIds: [OTHER_PERSONA_ID] });
    const response = await GET(new Request(`http://localhost/api/experiments/tests?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(403);
    expect(listPersonaTests).not.toHaveBeenCalled();
  });

  it('denies a key scoped to no persona', async () => {
    authAs({ isApiKey: true, personaIds: [] });
    expect((await GET(new Request(`http://localhost/api/experiments/tests?personaId=${PERSONA_ID}`))).status).toBe(403);
  });

  it('answers 500 when the list fails', async () => {
    vi.mocked(listPersonaTests).mockRejectedValue(new Error('down'));
    expect((await GET(new Request(`http://localhost/api/experiments/tests?personaId=${PERSONA_ID}`))).status).toBe(500);
  });
});

describe('POST /api/experiments/tests', () => {
  it('queues a test and answers it with its status', async () => {
    vi.mocked(queueTest).mockResolvedValue({ kind: 'queued', test: TEST });
    const response = await POST(jsonPost('/api/experiments/tests', QUEUE_BODY));
    expect(response.status).toBe(201);
    expect(await json(response)).toEqual({ success: true, test: TEST });
    expect(queueTest).toHaveBeenCalledWith(expect.anything(), USER_ID, QUEUE_BODY);
  });

  it.each([
    [{ ...QUEUE_BODY, targetPerVariant: undefined }, 'body.targetPerVariant'],
    [{ ...QUEUE_BODY, targetPerVariant: 5 }, 'body.targetPerVariant'],
    [{ ...QUEUE_BODY, targetPerVariant: 21 }, 'body.targetPerVariant'],
    [{ ...QUEUE_BODY, variable: 'description' }, 'body.variable'],
    [{ ...QUEUE_BODY, variable: 'title' }, 'body.thumbnailTag'],
    [{ ...QUEUE_BODY, variantB: { name: 'red x', description: 'same name' } }, 'body.variantB.name'],
    [{ ...QUEUE_BODY, hypothesis: ' ' }, 'body.hypothesis'],
    [{ ...QUEUE_BODY, extra: true }, 'body'],
  ])('refuses an invalid test before any write (%#)', async (body, field) => {
    const response = await POST(jsonPost('/api/experiments/tests', body));
    expect(response.status).toBe(400);
    expect(await json(response)).toMatchObject({ field });
    expect(queueTest).not.toHaveBeenCalled();
  });

  it('keeps a scoped API key to its own personas', async () => {
    authAs({ isApiKey: true, personaIds: [OTHER_PERSONA_ID] });
    expect((await POST(jsonPost('/api/experiments/tests', QUEUE_BODY))).status).toBe(403);
    expect(queueTest).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: 'persona_not_found' } as const, 404, 'PERSONA_NOT_FOUND'],
    [{ kind: 'account_not_bound' } as const, 400, 'VALIDATION_FAILED'],
    [{ kind: 'queue_full' } as const, 409, 'EXPERIMENT_QUEUE_FULL'],
  ])('answers a refused queue with its own status (%#)', async (outcome, status, code) => {
    vi.mocked(queueTest).mockResolvedValue(outcome);
    const response = await POST(jsonPost('/api/experiments/tests', QUEUE_BODY));
    expect(response.status).toBe(status);
    expect(await json(response)).toMatchObject({ code });
  });

  it('answers 500 when the queue write fails', async () => {
    vi.mocked(queueTest).mockRejectedValue(new Error('down'));
    expect((await POST(jsonPost('/api/experiments/tests', QUEUE_BODY))).status).toBe(500);
  });
});

describe('POST /api/experiments/tests/next-variant', () => {
  const ASSIGNMENT = {
    assignmentId: '44444444-4444-4444-8444-444444444444',
    experimentId: TEST_ID,
    variable: 'thumbnail' as const,
    arm: 'b' as const,
    armIndex: 2,
    variant: TEST.variantB,
    thumbnailTag: 'xMark' as const,
    expiresAt: '2026-12-03T00:00:00Z',
  };

  it('answers the variant the server picked for the next post', async () => {
    vi.mocked(assignNextVariant).mockResolvedValue({ kind: 'assigned', assignment: ASSIGNMENT });
    authAs({ isApiKey: true, personaIds: [PERSONA_ID] });
    const response = await NEXT_VARIANT(jsonPost('/api/experiments/tests/next-variant', { personaId: PERSONA_ID, accountId: 'UC-ana' }));
    expect(response.status).toBe(200);
    expect(NextVariantResponseSchema.parse(await response.json()).assignment).toEqual(ASSIGNMENT);
    expect(assignNextVariant).toHaveBeenCalledWith(expect.anything(), USER_ID, PERSONA_ID, 'UC-ana');
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), CALLER_RATE_LIMITS.experimentTestWrite.machine, USER_ID);
  });

  it('answers no assignment when no test runs or both arms are full, so the post goes out untested', async () => {
    vi.mocked(assignNextVariant).mockResolvedValue({ kind: 'none' });
    const response = await NEXT_VARIANT(jsonPost('/api/experiments/tests/next-variant', { personaId: PERSONA_ID, accountId: 'UC-ana' }));
    expect(await json(response)).toEqual({ success: true, assignment: null });
  });

  it.each([
    [{ kind: 'persona_not_found' } as const, 404],
    [{ kind: 'account_not_bound' } as const, 400],
  ])('refuses a persona or account the server does not know (%#)', async (outcome, status) => {
    vi.mocked(assignNextVariant).mockResolvedValue(outcome);
    const response = await NEXT_VARIANT(jsonPost('/api/experiments/tests/next-variant', { personaId: PERSONA_ID, accountId: 'UC-other' }));
    expect(response.status).toBe(status);
  });

  it('refuses a missing account and a foreign persona', async () => {
    expect((await NEXT_VARIANT(jsonPost('/api/experiments/tests/next-variant', { personaId: PERSONA_ID }))).status).toBe(400);
    authAs({ isApiKey: true, personaIds: [OTHER_PERSONA_ID] });
    expect((await NEXT_VARIANT(jsonPost('/api/experiments/tests/next-variant', { personaId: PERSONA_ID, accountId: 'UC-ana' }))).status).toBe(403);
    expect(assignNextVariant).not.toHaveBeenCalled();
  });

  it('answers 500 when the assignment fails', async () => {
    vi.mocked(assignNextVariant).mockRejectedValue(new Error('down'));
    expect((await NEXT_VARIANT(jsonPost('/api/experiments/tests/next-variant', { personaId: PERSONA_ID, accountId: 'UC-ana' }))).status).toBe(500);
  });
});

describe('POST /api/experiments/tests/[id]/stop', () => {
  it('lets the owner stop a test from the web app', async () => {
    vi.mocked(loadTest).mockResolvedValue(TEST);
    vi.mocked(stopTest).mockResolvedValue({ kind: 'stopped', test: { ...TEST, status: 'stopped', stoppedBy: 'owner' } });
    const response = await stop(TEST_ID);
    expect(response.status).toBe(200);
    expect(stopTest).toHaveBeenCalledWith(expect.anything(), USER_ID, TEST_ID, 'owner');
  });

  it('records an agent stop for an API key', async () => {
    authAs({ isApiKey: true, personaIds: null });
    vi.mocked(loadTest).mockResolvedValue(TEST);
    vi.mocked(stopTest).mockResolvedValue({ kind: 'stopped', test: { ...TEST, status: 'stopped', stoppedBy: 'agent' } });
    await stop(TEST_ID);
    expect(stopTest).toHaveBeenCalledWith(expect.anything(), USER_ID, TEST_ID, 'agent');
  });

  it('hides a test of a persona outside the key scope', async () => {
    authAs({ isApiKey: true, personaIds: [OTHER_PERSONA_ID] });
    vi.mocked(loadTest).mockResolvedValue(TEST);
    const response = await stop(TEST_ID);
    expect(response.status).toBe(404);
    expect(stopTest).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown test and 400 for a bad id', async () => {
    vi.mocked(loadTest).mockResolvedValue(null);
    expect((await stop(TEST_ID)).status).toBe(404);
    expect((await stop('nope')).status).toBe(400);
  });

  it('answers 409 for a test that already ended', async () => {
    vi.mocked(loadTest).mockResolvedValue(TEST);
    vi.mocked(stopTest).mockResolvedValue({ kind: 'ended' });
    const response = await stop(TEST_ID);
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ code: 'EXPERIMENT_ENDED' });
  });

  it('answers 404 when the test vanished between the read and the stop', async () => {
    vi.mocked(loadTest).mockResolvedValue(TEST);
    vi.mocked(stopTest).mockResolvedValue({ kind: 'not_found' });
    expect((await stop(TEST_ID)).status).toBe(404);
  });

  it('answers 500 when the stop fails', async () => {
    vi.mocked(loadTest).mockRejectedValue(new Error('down'));
    expect((await stop(TEST_ID)).status).toBe(500);
  });
});
