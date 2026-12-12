import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { seedSlotOutcomes } from '@/lib/native/seed';
import { applyNativeUpload } from '@/lib/publisher/native-accounts';
import { blankOutcome } from '@/lib/publisher/outcomes';
import type { AccountOutcome } from '@/lib/publisher/types';
import { findRepoRoot } from '@/test/repo-root';

const sql = readFileSync(join(findRepoRoot(import.meta.url), 'scripts', 'db', 'check-native-mixed-dispatch.sql'), 'utf8');
const NOW = new Date('2031-05-06T11:55:00.000Z');
const SLOT_AT = '2031-05-06T12:15:00.000Z';

function helperBody(name: string): string {
  const start = sql.indexOf(`create function pg_temp.${name}(`);
  if (start === -1) throw new Error(`the mixed dispatch check has no pg_temp.${name} helper`);
  return sql.slice(start, sql.indexOf('$$;', start));
}

function splitArgs(text: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "'") {
      quoted = !quoted;
    } else if (!quoted && character === '(') {
      depth += 1;
    } else if (!quoted && character === ')') {
      if (depth === 0) {
        args.push(text.slice(start, index));
        return args;
      }
      depth -= 1;
    } else if (!quoted && character === ',' && depth === 0) {
      args.push(text.slice(start, index));
      start = index + 1;
    }
  }
  return args;
}

function buildObjectArgs(body: string): string[] {
  const open = body.indexOf('jsonb_build_object(');
  if (open === -1) throw new Error('the helper builds no object');
  return splitArgs(body.slice(open + 'jsonb_build_object('.length))
    .map((arg) => arg.trim())
    .filter((arg) => arg !== '');
}

function keysOf(name: string): string[] {
  return buildObjectArgs(helperBody(name))
    .filter((_arg, index) => index % 2 === 0)
    .map((key) => key.replace(/'/g, ''))
    .sort();
}

function keyList(row: object): string[] {
  return Object.keys(row).sort();
}

function mixed(): { nativePlaceholder: AccountOutcome; alarmPlaceholder: AccountOutcome } {
  const { placeholders } = seedSlotOutcomes({
    slot: { status: 'ready', slotAt: SLOT_AT, mediaKind: 'upload', mediaStored: true, outcomes: [] },
    accounts: [
      { provider: 'youtube', accountId: 'yt-1' },
      { provider: 'instagram', accountId: 'ig-1' },
    ],
    now: NOW,
  });
  const [nativePlaceholder, alarmPlaceholder] = placeholders;
  if (nativePlaceholder === undefined || alarmPlaceholder === undefined) {
    throw new Error('the seed did not write the two placeholders of a mixed post');
  }
  return { nativePlaceholder, alarmPlaceholder };
}

describe('the mixed dispatch SQL check', () => {
  it('seeds the placeholder rows the publisher writes for both accounts', () => {
    const { nativePlaceholder, alarmPlaceholder } = mixed();

    expect(nativePlaceholder).toMatchObject({ provider: 'youtube', video: '', status: 'scheduled_pending' });
    expect(nativePlaceholder.nextEventAt).toBe(NOW.toISOString());
    expect(alarmPlaceholder).toMatchObject({ provider: 'instagram', video: '', status: 'scheduled_pending' });
    expect(alarmPlaceholder.nextEventAt).toBeUndefined();
  });

  it('builds its native upload row out of the same fields applyNativeUpload writes', () => {
    const uploaded = blankOutcome('youtube', 'yt-1', 'clip.mp4', 1);
    applyNativeUpload(uploaded, {
      network: 'youtube',
      publishAt: new Date(SLOT_AT),
      slotAt: SLOT_AT,
      now: NOW,
      source: { videoId: 'vid-1' },
    });

    expect(keysOf('native_outcome')).toEqual(keyList(uploaded));
    expect(keysOf('native_state')).toEqual(keyList(uploaded.native ?? {}));
  });

  it('builds its placeholder rows out of the same fields the seed writes', () => {
    const { nativePlaceholder, alarmPlaceholder } = mixed();

    expect(keysOf('native_placeholder')).toEqual(keyList(nativePlaceholder));
    expect(keysOf('alarm_placeholder')).toEqual(keyList(alarmPlaceholder));
  });
});
