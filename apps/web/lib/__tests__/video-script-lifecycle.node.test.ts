import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import {
  VIDEO_SCRIPT_IN_PRODUCTION,
  VIDEO_SCRIPT_LIFECYCLE,
  videoScriptReachableFrom,
} from '@/lib/contracts/video-script-lifecycle';
import { VIDEO_SCRIPT_STATUSES } from '@/lib/contracts/video-scripts-limits';

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(join(root, 'supabase', 'migrations', '146_remove-approval.sql'), 'utf8');

function statusesAfter(marker: string): string[] {
  const from = migration.indexOf(marker);
  if (from === -1) throw new Error(`marker not found: ${marker}`);
  const body = migration.slice(from + marker.length);
  return [...body.slice(0, body.indexOf(')')).matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
}

describe('video script statuses have one source', () => {
  it('matches the table check constraint exactly', () => {
    expect([...statusesAfter('check (status in (')].sort()).toEqual([...VIDEO_SCRIPT_STATUSES].sort());
  });

  it('starts ready for a video and ends as used or discarded', () => {
    expect(VIDEO_SCRIPT_LIFECYCLE.initial).toBe('ready');
    expect(VIDEO_SCRIPT_LIFECYCLE.terminals).toEqual(['used', 'discarded']);
  });
});

describe('video script production moves', () => {
  it('claims only a ready script', () => {
    expect(migration).toContain("set status = 'in_production'");
    expect(migration).toContain("and script.status = 'ready'");
    expect(VIDEO_SCRIPT_LIFECYCLE.previousStates('in_production')).toEqual(['ready']);
  });

  it('releases an in-production script back to the queue', () => {
    expect(VIDEO_SCRIPT_LIFECYCLE.canTransition(VIDEO_SCRIPT_IN_PRODUCTION, 'ready')).toBe(true);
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
    expect(videoScriptReachableFrom('ready')).toEqual(['in_production']);
    expect(videoScriptReachableFrom('discarded')).toEqual([]);
    expect(videoScriptReachableFrom('used')).toEqual([]);
  });

  it('answers an empty list for anything unrecognised', () => {
    expect(videoScriptReachableFrom('nonsense')).toEqual([]);
    expect(videoScriptReachableFrom(null)).toEqual([]);
    expect(videoScriptReachableFrom(undefined)).toEqual([]);
  });
});
