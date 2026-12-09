import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import {
  isPipelineStatus,
  PIPELINE_LIFECYCLE,
  PIPELINE_SCRIPT_MAX,
  PIPELINE_STATUSES,
  pipelineColumn,
  pipelineStatusMove,
  resolvePublishInstant,
} from '@/lib/pipeline-contract';

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(join(root, 'supabase/migrations/105_pipeline-persona-permissions.sql'), 'utf8');
const scopeMigration = readFileSync(join(root, 'supabase/migrations/117_api-key-persona-scope-only.sql'), 'utf8');

describe('pipeline status moves', () => {
  it('lets any caller with the persona reach the script stage', () => {
    expect(pipelineStatusMove('prompt', 'script_awaiting_approval')).toBe('allowed');
    expect(pipelineStatusMove('prompt', 'prompt_failed')).toBe('allowed');
  });

  it('lets any caller with the persona approve, upload and schedule', () => {
    expect(pipelineStatusMove('script_awaiting_approval', 'video_generating')).toBe('allowed');
    expect(pipelineStatusMove('video_generating', 'video_awaiting_approval')).toBe('allowed');
    expect(pipelineStatusMove('video_awaiting_approval', 'scheduled')).toBe('allowed');
  });

  it('lets only the owner reject, and retry returns to prompt', () => {
    expect(pipelineStatusMove('script_awaiting_approval', 'rejected')).toBe('owner');
    expect(pipelineStatusMove('video_awaiting_approval', 'rejected')).toBe('owner');
    expect(pipelineStatusMove('prompt_failed', 'prompt')).toBe('allowed');
    expect(pipelineStatusMove('rejected', 'prompt')).toBe('allowed');
  });

  it('refuses a jump that skips a stage or changes nothing', () => {
    expect(pipelineStatusMove('prompt', 'scheduled')).toBeNull();
    expect(pipelineStatusMove('prompt', 'video_awaiting_approval')).toBeNull();
    expect(pipelineStatusMove('prompt', 'prompt')).toBeNull();
    expect(pipelineStatusMove('prompt', 'rejected')).toBeNull();
  });

  it('groups the four kanban columns', () => {
    expect(pipelineColumn('prompt_failed')).toBe('prompt');
    expect(pipelineColumn('script_awaiting_approval')).toBe('script');
    expect(pipelineColumn('video_generating')).toBe('video');
    expect(pipelineColumn('scheduled')).toBe('scheduled');
  });

  it('groups every status into a known column', () => {
    for (const status of PIPELINE_STATUSES) {
      expect(['prompt', 'script', 'video', 'scheduled']).toContain(pipelineColumn(status));
    }
    expect(pipelineColumn('rejected')).toBe('prompt');
    expect(pipelineColumn('video_awaiting_approval')).toBe('video');
  });

  it('accepts only known pipeline statuses', () => {
    expect(isPipelineStatus('scheduled')).toBe(true);
    expect(isPipelineStatus('video_generating')).toBe(true);
    expect(isPipelineStatus('done')).toBe(false);
    expect(isPipelineStatus(null)).toBe(false);
    expect(isPipelineStatus(7)).toBe(false);
  });

  it('refuses sideways moves between the approval columns', () => {
    expect(pipelineStatusMove('script_awaiting_approval', 'scheduled')).toBeNull();
    expect(pipelineStatusMove('video_generating', 'scheduled')).toBeNull();
    expect(pipelineStatusMove('scheduled', 'video_awaiting_approval')).toBeNull();
    expect(pipelineStatusMove('scheduled', 'rejected')).toBeNull();
  });
});

describe('resolvePublishInstant', () => {
  const now = new Date(Date.now());
  const future = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  const past = new Date(now.getTime() - 60 * 60 * 1000).toISOString();

  it('keeps a future slot time when no publish time is given', () => {
    expect(resolvePublishInstant(future, undefined, false, now)).toEqual({ ok: true, value: future });
  });

  it('refuses to schedule now when the slot time already passed and no time is given', () => {
    expect(resolvePublishInstant(past, undefined, false, now)).toEqual({ ok: false, error: 'publishAt is required.' });
    expect(resolvePublishInstant('not-a-date', undefined, false, now)).toEqual({ ok: false, error: 'publishAt is required.' });
  });

  it('accepts an explicit future publish time', () => {
    expect(resolvePublishInstant(past, future, false, now)).toEqual({ ok: true, value: future });
  });

  it('rejects an explicit past publish time instead of publishing now', () => {
    expect(resolvePublishInstant(future, past, false, now)).toEqual({ ok: false, error: 'publishAt must be in the future.' });
    expect(resolvePublishInstant(future, 'not-a-date', false, now)).toEqual({ ok: false, error: 'publishAt must be a timestamp.' });
  });

  it('publishes now only when publishNow is set', () => {
    expect(resolvePublishInstant(past, undefined, true, now)).toEqual({ ok: true, value: now.toISOString() });
  });
});

describe('pipeline migration', () => {
  it('stores the stage columns and every pipeline status', () => {
    expect(migration).toContain('pipeline_status');
    expect(migration).toContain('created_by_api_key_id');
    expect(migration).toContain('updated_by_api_key_id');
    for (const status of PIPELINE_STATUSES) expect(migration).toContain(`'${status}'`);
    expect(migration).toContain(String(PIPELINE_SCRIPT_MAX));
    expect(migration).toContain('enable row level security');
  });

  it('replaces per-persona permissions with persona ids and one key mode', () => {
    expect(scopeMigration).toContain('drop table if exists public.api_key_persona_permissions');
    expect(scopeMigration).toContain('persona_ids');
    expect(scopeMigration).not.toContain('create table');
  });
});

describe('pipeline lifecycle and permission rules agree', () => {
  it('has a permission rule for every legal move', () => {
    for (const { from, to } of PIPELINE_LIFECYCLE.transitions()) {
      expect(pipelineStatusMove(from, to), `rule for ${from} -> ${to}`).not.toBeNull();
    }
  });

  it('refuses every move the lifecycle does not declare', () => {
    for (const from of PIPELINE_STATUSES) {
      for (const to of PIPELINE_STATUSES) {
        if (from === to || PIPELINE_LIFECYCLE.canTransition(from, to)) continue;
        expect(pipelineStatusMove(from, to), `${from} -> ${to}`).toBeNull();
      }
    }
  });

  it('refuses every move onto itself, even a legal one', () => {
    for (const status of PIPELINE_STATUSES) expect(pipelineStatusMove(status, status)).toBeNull();
  });

  it('ends at scheduled', () => {
    expect(PIPELINE_LIFECYCLE.isTerminal('scheduled')).toBe(true);
    expect(PIPELINE_LIFECYCLE.nextStates('scheduled')).toEqual([]);
  });
});
