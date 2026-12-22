import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/experiments/ab-run', () => ({ linkedPosts: vi.fn() }));

import { fakeSupabase, hasOp, opArgs, type FakeCall, type FakeResult } from '@/app/api/persona/__tests__/fake-supabase';
import { linkedPosts } from '@/lib/experiments/ab-run';
import {
  insertProposal,
  listPendingProposals,
  loadProposal,
  markProposalApplied,
  markProposalRejected,
  testEvidencePostIds,
  type ProposalRow,
} from '@/lib/persona-personality-proposals-store';

const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const COLUMNS =
  'id, persona_id, experiment_id, changes, layer, status, reason, decided_by, applied_version, created_at, decided_at, proposed_markdown, base_version';

function row(overrides: Partial<ProposalRow> = {}): ProposalRow {
  return {
    id: 'proposal-1',
    persona_id: PERSONA,
    experiment_id: 'test-1',
    changes: { tone: 'calm' },
    layer: 'style',
    status: 'pending',
    reason: 'tone won the test',
    decided_by: null,
    applied_version: null,
    created_at: '2026-12-20T10:00:00.000Z',
    decided_at: null,
    proposed_markdown: '# Personality\n\n## Tone\n\ncalm\n',
    base_version: 3,
    ...overrides,
  };
}

let handler: (call: FakeCall) => FakeResult = (_call: FakeCall) => ({ data: row() });

function client() {
  const fake = fakeSupabase((call) => handler(call));
  return { supabase: fake.client as unknown as SupabaseClient, calls: fake.calls };
}

function eqs(call: FakeCall): unknown[][] {
  return opArgs(call, 'eq');
}

beforeEach(() => {
  vi.clearAllMocks();
  handler = (_call: FakeCall) => ({ data: row() });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
});

describe('insertProposal', () => {
  const proposal = {
    personaId: PERSONA,
    experimentId: 'test-1',
    changes: { tone: 'calm' },
    layer: 'style' as const,
    reason: 'tone won the test',
    proposedMarkdown: '# Personality\n\n## Tone\n\ncalm\n',
    baseVersion: 3,
  };

  it('inserts a pending proposal scoped to the user and returns the parsed row', async () => {
    const { supabase, calls } = client();
    await expect(insertProposal(supabase, USER, proposal)).resolves.toEqual({ kind: 'proposed', row: row() });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.table).toBe('persona_personality_proposals');
    expect(opArgs(calls[0]!, 'insert')).toEqual([
      [
        {
          user_id: USER,
          persona_id: PERSONA,
          experiment_id: 'test-1',
          changes: { tone: 'calm' },
          layer: 'style',
          status: 'pending',
          reason: 'tone won the test',
          proposed_markdown: '# Personality\n\n## Tone\n\ncalm\n',
          base_version: 3,
        },
      ],
    ]);
    expect(opArgs(calls[0]!, 'select')).toEqual([[COLUMNS]]);
    expect(hasOp(calls[0]!, 'single')).toBe(true);
  });

  it('keeps a null base version for a persona without a personality yet', async () => {
    const { supabase, calls } = client();
    handler = () => ({ data: row({ base_version: null }) });
    const outcome = await insertProposal(supabase, USER, { ...proposal, baseVersion: null });
    expect(outcome).toEqual({ kind: 'proposed', row: row({ base_version: null }) });
    const inserted = opArgs(calls[0]!, 'insert')[0]?.[0] as Record<string, unknown>;
    expect(inserted.base_version).toBeNull();
  });

  it('maps a unique violation to test_used and a foreign key violation to test_not_eligible', async () => {
    handler = () => ({ data: null, error: { code: '23505', message: 'duplicate key' } });
    await expect(insertProposal(client().supabase, USER, proposal)).resolves.toEqual({ kind: 'test_used' });
    handler = () => ({ data: null, error: { code: '23503', message: 'foreign key' } });
    await expect(insertProposal(client().supabase, USER, proposal)).resolves.toEqual({ kind: 'test_not_eligible' });
  });

  it('throws with the database message on any other insert error', async () => {
    handler = () => ({ data: null, error: { code: '42501', message: 'permission denied' } });
    await expect(insertProposal(client().supabase, USER, proposal)).rejects.toThrow(
      'personality proposal insert failed: permission denied',
    );
  });

  it('throws when the inserted row has an unexpected shape', async () => {
    handler = () => ({ data: row({ status: 'bogus' as ProposalRow['status'] }) });
    await expect(insertProposal(client().supabase, USER, proposal)).rejects.toThrow(
      'personality proposal insert returned an unexpected shape',
    );
    handler = () => ({ data: null });
    await expect(insertProposal(client().supabase, USER, proposal)).rejects.toThrow(
      'personality proposal insert returned an unexpected shape',
    );
  });
});

describe('loadProposal', () => {
  it('reads one proposal by id and owner', async () => {
    const { supabase, calls } = client();
    await expect(loadProposal(supabase, USER, 'proposal-1')).resolves.toEqual(row());
    expect(opArgs(calls[0]!, 'select')).toEqual([[COLUMNS]]);
    expect(eqs(calls[0]!)).toEqual([
      ['id', 'proposal-1'],
      ['user_id', USER],
    ]);
    expect(hasOp(calls[0]!, 'maybeSingle')).toBe(true);
  });

  it('returns null when no proposal matches', async () => {
    handler = () => ({ data: null });
    await expect(loadProposal(client().supabase, USER, 'missing')).resolves.toBeNull();
  });

  it('throws on a read error and on an unexpected shape', async () => {
    handler = () => ({ data: null, error: { code: 'XX000', message: 'boom' } });
    await expect(loadProposal(client().supabase, USER, 'proposal-1')).rejects.toThrow(
      'personality proposal read failed: boom',
    );
    handler = () => ({ data: { ...row(), applied_version: 0 } });
    await expect(loadProposal(client().supabase, USER, 'proposal-1')).rejects.toThrow(
      'personality proposal read returned an unexpected shape',
    );
  });
});

describe('listPendingProposals', () => {
  it('lists pending proposals newest first with the list limit', async () => {
    const rows = [row({ id: 'newer' }), row({ id: 'older', created_at: '2026-12-19T10:00:00.000Z' })];
    handler = () => ({ data: rows });
    const { supabase, calls } = client();
    await expect(listPendingProposals(supabase, USER, PERSONA)).resolves.toEqual(rows);
    expect(eqs(calls[0]!)).toEqual([
      ['user_id', USER],
      ['persona_id', PERSONA],
      ['status', 'pending'],
    ]);
    expect(opArgs(calls[0]!, 'order')).toEqual([['created_at', { ascending: false }]]);
    expect(opArgs(calls[0]!, 'limit')).toEqual([[50]]);
  });

  it('returns an empty list when nothing is pending', async () => {
    handler = () => ({ data: [] });
    await expect(listPendingProposals(client().supabase, USER, PERSONA)).resolves.toEqual([]);
  });

  it('throws on a list error and on an unexpected shape', async () => {
    handler = () => ({ data: null, error: { code: 'XX000', message: 'boom' } });
    await expect(listPendingProposals(client().supabase, USER, PERSONA)).rejects.toThrow(
      'personality proposal list failed: boom',
    );
    handler = () => ({ data: [row({ layer: 'bogus' as ProposalRow['layer'] })] });
    await expect(listPendingProposals(client().supabase, USER, PERSONA)).rejects.toThrow(
      'personality proposal list returned an unexpected shape',
    );
  });
});

describe('markProposalApplied', () => {
  it('applies only a still-pending proposal and stamps decider, time and version', async () => {
    const decided = row({ status: 'applied', decided_by: 'auto', applied_version: 4, decided_at: '2026-12-21T12:00:00.000Z' });
    handler = () => ({ data: decided });
    const { supabase, calls } = client();
    await expect(markProposalApplied(supabase, USER, 'proposal-1', 'auto', 4)).resolves.toEqual({
      kind: 'decided',
      row: decided,
    });
    expect(opArgs(calls[0]!, 'update')).toEqual([
      [{ status: 'applied', decided_by: 'auto', decided_at: '2026-12-21T12:00:00.000Z', applied_version: 4 }],
    ]);
    expect(eqs(calls[0]!)).toEqual([
      ['id', 'proposal-1'],
      ['user_id', USER],
      ['status', 'pending'],
    ]);
    expect(opArgs(calls[0]!, 'select')).toEqual([[COLUMNS]]);
  });

  it('reports already_decided when the proposal exists but is no longer pending', async () => {
    handler = (call) =>
      hasOp(call, 'update') ? { data: null } : { data: row({ status: 'rejected', decided_by: 'owner' }) };
    const { supabase, calls } = client();
    await expect(markProposalApplied(supabase, USER, 'proposal-1', 'owner', 4)).resolves.toEqual({
      kind: 'already_decided',
    });
    expect(calls).toHaveLength(2);
  });

  it('reports not_found when the proposal does not exist for this user', async () => {
    handler = () => ({ data: null });
    await expect(markProposalApplied(client().supabase, USER, 'missing', 'owner', 4)).resolves.toEqual({
      kind: 'not_found',
    });
  });

  it('throws on an update error and on an unexpected shape', async () => {
    handler = () => ({ data: null, error: { code: 'XX000', message: 'boom' } });
    await expect(markProposalApplied(client().supabase, USER, 'proposal-1', 'owner', 4)).rejects.toThrow(
      'personality proposal apply failed: boom',
    );
    handler = () => ({ data: row({ reason: '' }) });
    await expect(markProposalApplied(client().supabase, USER, 'proposal-1', 'owner', 4)).rejects.toThrow(
      'personality proposal apply returned an unexpected shape',
    );
  });
});

describe('markProposalRejected', () => {
  it('rejects only a still-pending proposal as the owner with no applied version', async () => {
    const decided = row({ status: 'rejected', decided_by: 'owner', decided_at: '2026-12-21T12:00:00.000Z' });
    handler = () => ({ data: decided });
    const { supabase, calls } = client();
    await expect(markProposalRejected(supabase, USER, 'proposal-1')).resolves.toEqual({ kind: 'decided', row: decided });
    expect(opArgs(calls[0]!, 'update')).toEqual([
      [{ status: 'rejected', decided_by: 'owner', decided_at: '2026-12-21T12:00:00.000Z', applied_version: null }],
    ]);
    expect(eqs(calls[0]!)).toEqual([
      ['id', 'proposal-1'],
      ['user_id', USER],
      ['status', 'pending'],
    ]);
  });

  it('reports already_decided and not_found from the follow-up read', async () => {
    handler = (call) => (hasOp(call, 'update') ? { data: null } : { data: row({ status: 'applied', decided_by: 'auto', applied_version: 4 }) });
    await expect(markProposalRejected(client().supabase, USER, 'proposal-1')).resolves.toEqual({ kind: 'already_decided' });
    handler = () => ({ data: null });
    await expect(markProposalRejected(client().supabase, USER, 'missing')).resolves.toEqual({ kind: 'not_found' });
  });

  it('throws on an update error and on an unexpected shape', async () => {
    handler = () => ({ data: null, error: { code: 'XX000', message: 'boom' } });
    await expect(markProposalRejected(client().supabase, USER, 'proposal-1')).rejects.toThrow(
      'personality proposal reject failed: boom',
    );
    handler = () => ({ data: row({ decided_by: 'nobody' as ProposalRow['decided_by'] }) });
    await expect(markProposalRejected(client().supabase, USER, 'proposal-1')).rejects.toThrow(
      'personality proposal reject returned an unexpected shape',
    );
  });
});

describe('testEvidencePostIds', () => {
  it('takes the earliest published posts per arm, a-arm first, skipping unpublished', async () => {
    vi.mocked(linkedPosts).mockResolvedValue([
      { id: 'b-late', arm: 'b', publishedAt: '2026-12-03T00:00:00.000Z' },
      { id: 'a-late', arm: 'a', publishedAt: '2026-12-02T00:00:00.000Z' },
      { id: 'a-draft', arm: 'a', publishedAt: null },
      { id: 'b-early', arm: 'b', publishedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'a-early', arm: 'a', publishedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'b-draft', arm: 'b', publishedAt: null },
    ]);
    const { supabase } = client();
    await expect(testEvidencePostIds(supabase, USER, 'test-1')).resolves.toEqual([
      'a-early',
      'a-late',
      'b-early',
      'b-late',
    ]);
    expect(linkedPosts).toHaveBeenCalledWith(supabase, USER, 'test-1');
  });

  it('breaks equal publish times by post id', async () => {
    vi.mocked(linkedPosts).mockResolvedValue([
      { id: 'a-2', arm: 'a', publishedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'a-1', arm: 'a', publishedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'b-2', arm: 'b', publishedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'b-1', arm: 'b', publishedAt: '2026-12-01T00:00:00.000Z' },
    ]);
    await expect(testEvidencePostIds(client().supabase, USER, 'test-1')).resolves.toEqual(['a-1', 'a-2', 'b-1', 'b-2']);
  });

  it('caps each arm at half the evidence maximum', async () => {
    const posts = (['a', 'b'] as const).flatMap((arm) =>
      Array.from({ length: 12 }, (_, index) => ({
        id: `${arm}-${String(index).padStart(2, '0')}`,
        arm,
        publishedAt: `2026-12-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      })),
    );
    vi.mocked(linkedPosts).mockResolvedValue([...posts].reverse());
    const ids = await testEvidencePostIds(client().supabase, USER, 'test-1');
    expect(ids).toHaveLength(20);
    expect(ids.slice(0, 10)).toEqual(Array.from({ length: 10 }, (_, i) => `a-${String(i).padStart(2, '0')}`));
    expect(ids.slice(10)).toEqual(Array.from({ length: 10 }, (_, i) => `b-${String(i).padStart(2, '0')}`));
  });

  it('returns no evidence when nothing is published', async () => {
    vi.mocked(linkedPosts).mockResolvedValue([{ id: 'a-draft', arm: 'a', publishedAt: null }]);
    await expect(testEvidencePostIds(client().supabase, USER, 'test-1')).resolves.toEqual([]);
  });
});
