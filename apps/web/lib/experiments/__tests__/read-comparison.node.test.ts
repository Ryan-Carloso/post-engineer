import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));

import { COMPARISON_ROW_LIMIT } from '../comparison-limits';
import { comparisonPeriod } from '../publish-guardrail';
import { readPromptComparison } from '../read-comparison';

const A = '11111111-1111-4111-8111-111111111111';

interface Call {
  table: string;
  method: string;
  args: unknown[];
}

function fakeDb(results: Record<string, { data: unknown; error: unknown }>): { client: SupabaseClient; calls: Call[] } {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'in', 'order', 'limit', 'gte', 'lte', 'not', 'or']) {
        chain[method] = (...args: unknown[]) => {
          calls.push({ table, method, args });
          return chain;
        };
      }
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(results[table] ?? { data: [], error: null }).then(resolve);
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const COLLECTED_AT = '2026-06-08T12:00:00.000Z';

function row(views: number | null, promptVersionId: string | null, accountId = 'yt-1', collectedAt = COLLECTED_AT): Record<string, unknown> {
  return { provider: 'youtube', account_id: accountId, views, prompt_version_id: promptVersionId, collected_at: collectedAt };
}

function publish(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    prompt_version_id: A,
    status: 'failed',
    publish_outcomes: [],
    schedule_id: 's-1',
    slot_at: '2026-06-02T12:00:00.000Z',
    ...overrides,
  };
}

describe('readPromptComparison', () => {
  it('reads the user window, newest first, one row past the cap, then the referenced versions only', async () => {
    const db = fakeDb({
      post_metrics: { data: [row(100, A), row(50, null), row(null, A)], error: null },
      prompt_versions: { data: [{ id: A, slug: 'calm-hook', title: 'Calm hook', version: 2, source: 'user', owner_id: 'user-1', prompt_id: 'p-1' }], error: null },
    });
    const outcome = await readPromptComparison(db.client, { userId: 'user-1', window: '28d', personaIds: null });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.window).toBe('28d');
    expect(outcome.value.truncated).toBe(false);
    expect(outcome.value.accounts[0]?.videos).toBe(2);
    expect(outcome.value.accounts[0]?.prompts[0]).toMatchObject({
      versionId: `legacy:${A}`,
      title: 'Calm hook',
      version: 2,
      videos: 1,
      views: [100],
      publishFailures: { failed: 0, attempted: 0 },
    });
    expect(outcome.value.accounts[0]?.prompts[1]).toMatchObject({ versionId: null, views: [50] });
    expect(db.calls.filter((call) => call.table === 'post_metrics').map((call) => [call.method, ...call.args])).toEqual([
      ['select', 'provider, account_id, views, prompt_version_id, prompt_ref, collected_at'],
      ['eq', 'user_id', 'user-1'],
      ['eq', 'metrics_window', '28d'],
      ['order', 'collected_at', { ascending: false }],
      ['order', 'id', { ascending: true }],
      ['limit', COMPARISON_ROW_LIMIT + 1],
    ]);
    expect(db.calls.find((call) => call.table === 'prompt_versions' && call.method === 'in')?.args).toEqual(['id', [A]]);
  });

  it('limits the comparison to the requested personas', async () => {
    const db = fakeDb({ post_metrics: { data: [], error: null } });
    await readPromptComparison(db.client, { userId: 'user-1', window: '7d', personaIds: ['p-1'] });
    expect(db.calls.find((call) => call.method === 'in')?.args).toEqual(['persona_id', ['p-1']]);
  });

  it('answers an empty comparison for an empty persona filter, without any query', async () => {
    const db = fakeDb({});
    const outcome = await readPromptComparison(db.client, { userId: 'user-1', window: '7d', personaIds: [] });
    expect(outcome).toEqual({ ok: true, value: { window: '7d', accounts: [], truncated: false } });
    expect(db.calls).toEqual([]);
  });

  it('reports truncation and compares only the capped rows', async () => {
    const rows = Array.from({ length: COMPARISON_ROW_LIMIT + 1 }, () => row(10, A));
    const db = fakeDb({ post_metrics: { data: rows, error: null }, prompt_versions: { data: [], error: null } });
    const outcome = await readPromptComparison(db.client, { userId: 'user-1', window: '7d', personaIds: null });
    expect(outcome.ok && outcome.value.truncated).toBe(true);
    expect(outcome.ok && outcome.value.accounts[0]?.videos).toBe(COMPARISON_ROW_LIMIT);
  });

  it('skips the version read when no video names a prompt', async () => {
    const db = fakeDb({ post_metrics: { data: [row(10, null)], error: null } });
    const outcome = await readPromptComparison(db.client, { userId: 'user-1', window: '7d', personaIds: null });
    expect(outcome).toEqual({ ok: true, value: { window: '7d', accounts: [], truncated: false } });
    expect(db.calls.some((call) => call.table === 'prompt_versions')).toBe(false);
  });

  it('names the prompt of another user by its current public title, not by the title saved with the version', async () => {
    const db = fakeDb({
      post_metrics: { data: [row(100, A)], error: null },
      prompt_versions: {
        data: [{ id: A, slug: 'calm-hook', title: 'Private first title', version: 2, source: 'user', owner_id: 'user-2', prompt_id: 'p-9' }],
        error: null,
      },
      user_prompts: { data: [{ id: 'p-9', title: 'Calm hook' }], error: null },
    });
    const outcome = await readPromptComparison(db.client, { userId: 'user-1', window: '28d', personaIds: null });
    expect(outcome.ok && outcome.value.accounts[0]?.prompts[0]).toMatchObject({ slug: 'calm-hook', title: 'Calm hook', version: 2 });
  });

  it('drops a version row with an unknown source', async () => {
    const db = fakeDb({
      post_metrics: { data: [row(10, A)], error: null },
      prompt_versions: { data: [{ id: A, slug: 's', title: 'T', version: 1, source: 'legacy' }], error: null },
    });
    const outcome = await readPromptComparison(db.client, { userId: 'user-1', window: '7d', personaIds: null });
    expect(outcome.ok && outcome.value.accounts[0]?.prompts[0]).toMatchObject({ versionId: `legacy:${A}`, title: null });
  });

  it('counts publish failures of the same period and leaves another persona out of the requested filter', async () => {
    const posts = [
      publish(),
      publish({ schedule_id: 's-2', status: 'published', publish_outcomes: [{ status: 'published' }, { status: 'failed' }] }),
      publish({ slot_at: '2020-01-01T00:00:00.000Z' }),
    ];
    const schedules = [
      { id: 's-1', persona_id: 'p-1' },
      { id: 's-2', persona_id: 'p-2' },
    ];
    const versions = [{ id: A, slug: 'calm-hook', title: 'Calm hook', version: 2, source: 'user', owner_id: 'user-1', prompt_id: 'p-1' }];
    const filtered = fakeDb({
      post_metrics: { data: [row(100, A), row(40, A)], error: null },
      prompt_versions: { data: versions, error: null },
      schedules: { data: schedules, error: null },
      scheduled_posts: { data: posts, error: null },
    });
    const period = comparisonPeriod([COLLECTED_AT], '7d');
    const filteredOutcome = await readPromptComparison(filtered.client, { userId: 'user-1', window: '7d', personaIds: ['p-1'] });
    expect(filteredOutcome.ok && filteredOutcome.value.accounts[0]?.prompts[0]).toMatchObject({
      views: [100, 40],
      publishFailures: { failed: 1, attempted: 1 },
    });
    expect(filtered.calls.find((call) => call.table === 'schedules' && call.method === 'in')?.args).toEqual(['persona_id', ['p-1']]);
    expect(filtered.calls.find((call) => call.table === 'scheduled_posts' && call.method === 'gte')?.args).toEqual(['slot_at', period?.start]);
    expect(filtered.calls.find((call) => call.table === 'scheduled_posts' && call.method === 'lte')?.args).toEqual(['slot_at', period?.end]);
    expect(filtered.calls.find((call) => call.table === 'scheduled_posts' && call.method === 'in')?.args).toEqual(['schedule_id', ['s-1']]);
    expect(filtered.calls.find((call) => call.table === 'scheduled_posts' && call.method === 'or')?.args).toEqual([
      'prompt_ref.not.is.null,prompt_version_id.not.is.null',
    ]);
    expect(filtered.calls.find((call) => call.table === 'post_metrics' && call.method === 'in')?.args).toEqual(['persona_id', ['p-1']]);

    const open = fakeDb({
      post_metrics: { data: [row(100, A), row(40, A)], error: null },
      prompt_versions: { data: versions, error: null },
      scheduled_posts: { data: posts, error: null },
    });
    const openOutcome = await readPromptComparison(open.client, { userId: 'user-1', window: '7d', personaIds: null });
    expect(openOutcome.ok && openOutcome.value.accounts[0]?.prompts[0]?.publishFailures).toEqual({ failed: 2, attempted: 3 });
    expect(open.calls.some((call) => call.table === 'schedules')).toBe(false);
  });

  it('skips the publish read when the requested persona has no schedule', async () => {
    const db = fakeDb({
      post_metrics: { data: [row(10, A)], error: null },
      prompt_versions: { data: [], error: null },
      schedules: { data: [{ id: 's-2', persona_id: 'p-2' }], error: null },
      scheduled_posts: { data: [publish()], error: null },
    });
    const outcome = await readPromptComparison(db.client, { userId: 'user-1', window: '7d', personaIds: ['p-1'] });
    expect(outcome.ok && outcome.value.accounts[0]?.prompts[0]?.publishFailures).toEqual({ failed: 0, attempted: 0 });
    expect(db.calls.some((call) => call.table === 'scheduled_posts')).toBe(false);
  });

  it('returns the cause of a failed publish read and of a failed schedule read', async () => {
    const publishError = { message: 'posts down' };
    const failedPosts = await readPromptComparison(
      fakeDb({
        post_metrics: { data: [row(10, A)], error: null },
        prompt_versions: { data: [], error: null },
        scheduled_posts: { data: null, error: publishError },
      }).client,
      { userId: 'u', window: '7d', personaIds: null },
    );
    expect(failedPosts).toEqual({ ok: false, cause: publishError });
    const schedulesError = { message: 'schedules down' };
    const failedSchedules = await readPromptComparison(
      fakeDb({
        post_metrics: { data: [row(10, A)], error: null },
        prompt_versions: { data: [], error: null },
        schedules: { data: null, error: schedulesError },
      }).client,
      { userId: 'u', window: '7d', personaIds: ['p-1'] },
    );
    expect(failedSchedules).toEqual({ ok: false, cause: schedulesError });
  });

  it('returns the cause of a failed metrics read and of a failed version read', async () => {
    const metricsError = { message: 'metrics down' };
    const failedMetrics = await readPromptComparison(fakeDb({ post_metrics: { data: null, error: metricsError } }).client, { userId: 'u', window: '7d', personaIds: null });
    expect(failedMetrics).toEqual({ ok: false, cause: metricsError });
    const versionsError = { message: 'versions down' };
    const failedVersions = await readPromptComparison(
      fakeDb({ post_metrics: { data: [row(10, A)], error: null }, prompt_versions: { data: null, error: versionsError } }).client,
      { userId: 'u', window: '7d', personaIds: null },
    );
    expect(failedVersions).toEqual({ ok: false, cause: versionsError });
  });
});
