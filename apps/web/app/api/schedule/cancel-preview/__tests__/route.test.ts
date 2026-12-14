import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: vi.fn() }));

import { GET } from '../route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';

const USER_ID = 'user-1';
const SCHEDULE_ID = '11111111-1111-4111-8111-111111111111';
const PERSONA_ID = '22222222-2222-4222-8222-222222222222';

interface Fixtures {
  schedule?: Record<string, unknown> | null;
  slots?: Record<string, unknown>[];
  persona?: Record<string, unknown> | null;
  auth?: { isApiKey?: boolean; personaIds?: string[] | null };
}

function fakeClient(fixtures: Fixtures) {
  const slotFilters: Array<[string, unknown]> = [];
  const client = {
    from: vi.fn((table: string) => {
      if (table === 'schedules') {
        const chain = {
          select: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          single: vi.fn(async () => ({ data: fixtures.schedule ?? null, error: fixtures.schedule ? null : { code: 'PGRST116' } })),
        };
        return chain;
      }
      if (table === 'personas') {
        const chain = {
          select: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          single: vi.fn(async () => ({ data: fixtures.persona ?? null, error: null })),
        };
        return chain;
      }
      const slots = {
        select: vi.fn(() => slots),
        eq: vi.fn((column: string, value: unknown) => {
          slotFilters.push([column, value]);
          return slots;
        }),
        order: vi.fn(async () => ({ data: fixtures.slots ?? [], error: null })),
      };
      return slots;
    }),
  };
  return { client, slotFilters };
}

function request(query: string): NextRequest {
  return new NextRequest(`https://app.test/api/schedule/cancel-preview${query}`);
}

function arrange(fixtures: Fixtures) {
  const { client, slotFilters } = fakeClient(fixtures);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, isApiKey: fixtures.auth?.isApiKey ?? false, personaIds: fixtures.auth?.personaIds ?? null },
    error: null,
  } as never);
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  return { slotFilters };
}

const SCHEDULE = { id: SCHEDULE_ID, persona_id: PERSONA_ID, providers: ['youtube', 'bluesky'], publish_mode: 'scheduled' };
const PERSONA = { id: PERSONA_ID, name: 'Maya' };
const SLOTS = [
  { id: 'post-1', slot_at: '2026-12-14T10:00:00Z', status: 'ready', title: 'Launch day' },
  { id: 'post-2', slot_at: '2026-12-15T10:00:00Z', status: 'awaiting_approval', title: null },
  { id: 'post-3', slot_at: '2026-12-13T10:00:00Z', status: 'published', title: 'Earlier' },
  { id: 'post-4', slot_at: '2026-12-16T10:00:00Z', status: 'failed', title: 'Boom' },
];

describe('GET /api/schedule/cancel-preview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('answers what a cancel would remove, without removing anything', async () => {
    const { slotFilters } = arrange({ schedule: SCHEDULE, persona: PERSONA, slots: SLOTS });

    const response = await GET(request(`?id=${SCHEDULE_ID}`));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      success: true,
      schedule: { id: SCHEDULE_ID, persona: PERSONA, providers: ['youtube', 'bluesky'], publishMode: 'scheduled' },
      counts: { cancellable: 2, publishing: 0, published: 1, failed: 1, expired: 0, total: 4 },
      posts: [
        { id: 'post-1', publishAt: '2026-12-14T10:00:00Z', status: 'ready', title: 'Launch day' },
        { id: 'post-2', publishAt: '2026-12-15T10:00:00Z', status: 'awaiting_approval', title: null },
      ],
      postsTotal: 2,
    });
    expect(slotFilters).toContainEqual(['user_id', USER_ID]);
    expect(slotFilters).toContainEqual(['schedule_id', SCHEDULE_ID]);
  });

  it('caps the listed posts while the counts keep every one', async () => {
    const many = Array.from({ length: 13 }, (_, index) => ({
      id: `post-${index}`,
      slot_at: `2026-12-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
      status: 'ready',
      title: `Post ${index}`,
    }));
    arrange({ schedule: SCHEDULE, persona: PERSONA, slots: many });

    const body = await (await GET(request(`?id=${SCHEDULE_ID}`))).json();

    expect(body.counts.cancellable).toBe(13);
    expect(body.posts).toHaveLength(10);
    expect(body.postsTotal).toBe(13);
  });

  it('refuses a schedule that no longer exists', async () => {
    arrange({ schedule: null });

    const response = await GET(request(`?id=${SCHEDULE_ID}`));

    expect(response.status).toBe(404);
    expect((await response.json()).error).toContain('Schedule not found');
  });

  it('refuses a scoped key on a schedule of another persona', async () => {
    arrange({ schedule: SCHEDULE, auth: { isApiKey: true, personaIds: ['some-other-persona'] } });

    const response = await GET(request(`?id=${SCHEDULE_ID}`));

    expect(response.status).toBe(403);
  });

  it('reports nothing to cancel for a schedule with no unpublished post', async () => {
    arrange({ schedule: SCHEDULE, persona: PERSONA, slots: [{ id: 'post-9', slot_at: '2026-12-13T10:00:00Z', status: 'published', title: null }] });

    const body = await (await GET(request(`?id=${SCHEDULE_ID}`))).json();

    expect(body.counts.cancellable).toBe(0);
    expect(body.posts).toEqual([]);
  });
});
