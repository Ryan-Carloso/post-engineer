import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import {
  VIDEO_SCRIPT_BODY_MAX,
  VIDEO_SCRIPT_HOOK_MAX,
  VIDEO_SCRIPT_MAX_PER_USER,
  VIDEO_SCRIPT_NOTE_MAX,
  VIDEO_SCRIPT_SOURCES_MAX,
  VIDEO_SCRIPT_TITLE_MAX,
} from '@/lib/contracts/video-scripts';

interface Snapshot {
  tables: Record<string, { constraints: Record<string, string> }>;
}

const snapshot = JSON.parse(readFileSync(join(findRepoRoot(import.meta.url), 'supabase', 'schema.snapshot.json'), 'utf8')) as Snapshot;
const checks = snapshot.tables.video_scripts.constraints;

describe('video_scripts checks match the script contract', () => {
  it.each([
    ['video_scripts_title_check', 'title', VIDEO_SCRIPT_TITLE_MAX],
    ['video_scripts_hook_check', 'hook', VIDEO_SCRIPT_HOOK_MAX],
    ['video_scripts_body_check', 'body', VIDEO_SCRIPT_BODY_MAX],
    ['video_scripts_release_note_check', 'release_note', VIDEO_SCRIPT_NOTE_MAX],
  ])('%s caps %s at the contract limit', (constraint, column, max) => {
    expect(checks[constraint]).toContain(`char_length(${column}) <= ${max}`);
  });

  it('video_scripts_sources_shape caps sources at the contract limit', () => {
    expect(checks.video_scripts_sources_shape).toContain(`jsonb_array_length(sources) <= ${VIDEO_SCRIPT_SOURCES_MAX}`);
  });

  it('caps the scripts of a user at the contract number, after a lock for that user', () => {
    const sql = readFileSync(join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '194_video-scripts-per-user-cap.sql'), 'utf8');
    expect(sql).toContain(`v_total >= ${VIDEO_SCRIPT_MAX_PER_USER}`);
    expect(sql.indexOf('pg_advisory_xact_lock')).toBeLessThan(sql.indexOf('v_total >='));
  });
});
