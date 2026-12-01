import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import {
  PIPELINE_SCRIPT_MAX,
  PIPELINE_SCOPES,
  PIPELINE_STATUSES,
  pipelineColumn,
  scopesForStatusMove,
} from '@/lib/pipeline-contract';
import { missingScope, parsePersonaGrants } from '@/lib/pipeline-permissions';

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(join(root, 'supabase/migrations/105_pipeline-persona-permissions.sql'), 'utf8');

describe('pipeline status moves', () => {
  it('lets a script scope attach a script and records a failure', () => {
    expect(scopesForStatusMove('prompt', 'script_awaiting_approval', false)).toEqual(['scripts:create']);
    expect(scopesForStatusMove('prompt', 'prompt_failed', false)).toEqual(['scripts:create']);
  });

  it('keeps a post in the approval column when approve is missing', () => {
    expect(scopesForStatusMove('script_awaiting_approval', 'video_generating', false)).toEqual(['approve']);
    expect(scopesForStatusMove('video_awaiting_approval', 'scheduled', false)).toEqual(['approve', 'schedule']);
  });

  it('publishes now only with the publish scope', () => {
    expect(scopesForStatusMove('video_awaiting_approval', 'scheduled', true)).toEqual(['publish']);
  });

  it('lets only the owner reject, and retry returns to prompt', () => {
    expect(scopesForStatusMove('script_awaiting_approval', 'rejected', false)).toBe('session');
    expect(scopesForStatusMove('video_awaiting_approval', 'rejected', false)).toBe('session');
    expect(scopesForStatusMove('prompt_failed', 'prompt', false)).toEqual(['scripts:create']);
    expect(scopesForStatusMove('rejected', 'prompt', false)).toEqual(['scripts:create']);
  });

  it('refuses a jump that skips a stage', () => {
    expect(scopesForStatusMove('prompt', 'scheduled', false)).toBeNull();
    expect(scopesForStatusMove('prompt', 'video_awaiting_approval', false)).toBeNull();
  });

  it('groups the four kanban columns', () => {
    expect(pipelineColumn('prompt_failed')).toBe('prompt');
    expect(pipelineColumn('script_awaiting_approval')).toBe('script');
    expect(pipelineColumn('video_generating')).toBe('video');
    expect(pipelineColumn('scheduled')).toBe('scheduled');
  });
});

describe('persona grants', () => {
  it('rejects an unknown scope and a repeated persona', () => {
    expect(parsePersonaGrants([{ personaId: '11111111-1111-4111-8111-111111111111', scopes: ['nope'] }]).ok).toBe(false);
    const id = '11111111-1111-4111-8111-111111111111';
    expect(parsePersonaGrants([{ personaId: id, scopes: [] }, { personaId: id, scopes: [] }]).ok).toBe(false);
  });

  it('reports the missing scope for a persona the key cannot use', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(missingScope([{ personaId: id, scopes: ['scripts:create'] }], id, 'approve')).toBe(true);
    expect(missingScope([{ personaId: id, scopes: ['approve'] }], id, 'approve')).toBe(false);
    expect(missingScope([], id, 'scripts:create')).toBe(true);
  });
});

describe('pipeline migration', () => {
  it('stores the stage columns and the permission table', () => {
    expect(migration).toContain('api_key_persona_permissions');
    expect(migration).toContain('pipeline_status');
    expect(migration).toContain('created_by_api_key_id');
    for (const status of PIPELINE_STATUSES) expect(migration).toContain(`'${status}'`);
    for (const scope of PIPELINE_SCOPES) expect(migration).toContain(`'${scope}'`);
    expect(migration).toContain(String(PIPELINE_SCRIPT_MAX));
    expect(migration).toContain('enable row level security');
    expect(migration).toContain('revoke all on table public.api_key_persona_permissions from anon, authenticated');
  });
});
