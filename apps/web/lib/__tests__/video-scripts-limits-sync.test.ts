import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import {
  VIDEO_SCRIPT_BODY_MAX,
  VIDEO_SCRIPT_HOOK_MAX,
  VIDEO_SCRIPT_NOTE_MAX,
  VIDEO_SCRIPT_STATUSES,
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
    ['video_scripts_review_note_check', 'review_note', VIDEO_SCRIPT_NOTE_MAX],
  ])('%s caps %s at the contract limit', (constraint, column, max) => {
    expect(checks[constraint]).toContain(`char_length(${column}) <= ${max}`);
  });

  it('allows exactly the contract statuses', () => {
    const stored = [...checks.video_scripts_status_check.matchAll(/'([a-z_]+)'::text/g)].map((match) => match[1]);
    expect(stored).toEqual([...VIDEO_SCRIPT_STATUSES]);
  });
});
