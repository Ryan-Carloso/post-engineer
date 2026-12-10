import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import {
  VIDEO_SCRIPT_IN_PRODUCTION,
  VIDEO_SCRIPT_LIFECYCLE,
  videoScriptReachableFrom,
  type VideoScriptStatus,
} from '@/lib/contracts/video-script-lifecycle';
import { VIDEO_SCRIPT_STATUSES } from '@/lib/contracts/video-scripts-limits';

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(join(root, 'supabase', 'migrations', '098_video-scripts.sql'), 'utf8');

function statusesAfter(marker: string): string[] {
  const from = migration.indexOf(marker);
  if (from === -1) throw new Error(`marker not found: ${marker}`);
  const body = migration.slice(from + marker.length);
  return [...body.slice(0, body.indexOf(')')).matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
}

describe('video script statuses have one source', () => {
  it('matches the table check constraint exactly', () => {
    expect([...statusesAfter("check (status in (")].sort()).toEqual([...VIDEO_SCRIPT_STATUSES].sort());
  });

  it('starts as a draft and ends as used', () => {
    expect(VIDEO_SCRIPT_LIFECYCLE.initial).toBe('draft');
    expect(VIDEO_SCRIPT_LIFECYCLE.terminals).toEqual(['used']);
  });
});

describe('video script review matches review_video_script', () => {
  it('approves only from draft or rejected', () => {
    const approvable = statusesAfter("p_decision = 'approve' and script.status in (");
    expect(approvable.sort()).toEqual(['draft', 'rejected']);
    for (const status of approvable) {
      expect(VIDEO_SCRIPT_LIFECYCLE.canTransition(status as VideoScriptStatus, 'approved')).toBe(true);
    }
  });

  it('rejects only from draft or approved', () => {
    const rejectable = statusesAfter("p_decision = 'reject' and script.status in (");
    expect(rejectable.sort()).toEqual(['approved', 'draft']);
    for (const status of rejectable) {
      expect(VIDEO_SCRIPT_LIFECYCLE.canTransition(status as VideoScriptStatus, 'rejected')).toBe(true);
    }
  });

  it('refuses a review decision the lifecycle does not declare', () => {
    expect(VIDEO_SCRIPT_LIFECYCLE.canTransition('in_production', 'rejected')).toBe(false);
    expect(VIDEO_SCRIPT_LIFECYCLE.canTransition('used', 'approved')).toBe(false);
    expect(VIDEO_SCRIPT_LIFECYCLE.canTransition('draft', 'in_production')).toBe(false);
  });
});

describe('video script production moves', () => {
  it('claims only an approved script', () => {
    expect(migration).toContain("set status = 'in_production'");
    expect(migration).toContain("and script.status = 'approved'");
    expect(VIDEO_SCRIPT_LIFECYCLE.previousStates('in_production')).toEqual(['approved']);
  });

  it('releases an in-production script back to approved', () => {
    expect(VIDEO_SCRIPT_LIFECYCLE.canTransition(VIDEO_SCRIPT_IN_PRODUCTION, 'approved')).toBe(true);
  });

  it('marks a script used only from production', () => {
    expect(VIDEO_SCRIPT_LIFECYCLE.previousStates('used')).toEqual([VIDEO_SCRIPT_IN_PRODUCTION]);
  });

  it('names production as the single status that leads to used', () => {
    const leading = VIDEO_SCRIPT_STATUSES.filter((status) =>
      VIDEO_SCRIPT_LIFECYCLE.canTransition(status, 'used'),
    );
    expect(leading).toEqual([VIDEO_SCRIPT_IN_PRODUCTION]);
  });
});

describe('videoScriptReachableFrom', () => {
  it('reports where a script can go next', () => {
    expect(videoScriptReachableFrom('draft')).toEqual(['approved', 'rejected']);
    expect(videoScriptReachableFrom('rejected')).toEqual(['approved']);
    expect(videoScriptReachableFrom('used')).toEqual([]);
  });

  it('answers an empty list for anything unrecognised', () => {
    expect(videoScriptReachableFrom('nonsense')).toEqual([]);
    expect(videoScriptReachableFrom(null)).toEqual([]);
    expect(videoScriptReachableFrom(undefined)).toEqual([]);
  });
});
