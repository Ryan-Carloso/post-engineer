import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { ALLOWLIST_PATH, findViolations, parseAllowlist, run } from './check.mjs';
import { scanSource } from './scan.mjs';

const ROUTE = 'apps/web/app/api/x/route.ts';

function kinds(file, text) {
  return scanSource(file, text).sinks.map((sink) => sink.kind);
}

test('expiry writes on video_uploads and scheduled_posts and the two RPCs are sinks', () => {
  const text = `
    export async function write(supabase, store, patch) {
      await supabase.from('video_uploads').update({ expires_at: later }).eq('id', id);
      await (supabase.from('video_uploads' as never) as any).insert({ id, expires_at: later });
      await store.updateUpload(id, 'ready', { expires_at: later });
      await supabase.from('scheduled_posts').update({ media_expires_at: later }).eq('id', id);
      patch.media_expires_at = later;
      await supabase.rpc('retain_slot_media', { p_slot_id: id });
      await supabase.rpc('retry_failed_slot', { p_slot_id: id });
    }
  `;
  assert.deepEqual(kinds(ROUTE, text), [
    'video-upload-expires-at',
    'video-upload-expires-at',
    'video-upload-expires-at',
    'slot-media-expires-at',
    'slot-media-expires-at',
    'retain-slot-media-rpc',
    'retry-failed-slot-rpc',
  ]);
});

test('clearing an expiry, other tables, other columns and type declarations are not sinks', () => {
  const text = `
    type Patch = { media_expires_at?: null; expires_at: string };
    export async function write(supabase, store, patch) {
      await supabase.from('scheduled_posts').update({ media_expires_at: null, status: 'ready' });
      patch.media_expires_at = null;
      await supabase.from('oauth_states').insert({ expires_at: later });
      await store.updateUpload(id, 'ready', { status: 'consumed' });
      await supabase.rpc('claim_publish_slot', {});
    }
  `;
  assert.deepEqual(kinds(ROUTE, text), []);
});

test('a patch reached through a variable fails closed instead of reporting no sink', () => {
  const text = `
    export async function write(supabase, store, patch) {
      await store.updateUpload(id, 'ready', patch);
      await supabase.from('video_uploads').update(patch).eq('id', id);
      await store.updateUpload(id, 'ready');
    }
  `;
  assert.deepEqual(kinds(ROUTE, text), ['video-upload-expires-at', 'video-upload-expires-at']);
});

test('assigning expires_at, or spreading an unknown patch, is a sink', () => {
  const text = `
    export async function write(store, patch) {
      patch.expires_at = later;
      await store.updateUpload(id, 'ready', { ...patch });
    }
  `;
  assert.deepEqual(kinds(ROUTE, text), ['video-upload-expires-at', 'video-upload-expires-at']);
});

test('a variable patch that skips the sync is a violation', () => {
  const text = `export async function f(supabase, patch) { await supabase.from('video_uploads').update(patch).eq('id', id); }`;
  const violations = findViolations([scanSource(ROUTE, text)], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /^video-upload-expires-at changes a media expiry without syncing/);
});

test('a write without a sync in the file or its imports is a violation', () => {
  const text = `export async function f(store) { await store.updateUpload(id, 'ready', { expires_at: later }); }`;
  const violations = findViolations([scanSource(ROUTE, text)], []);
  assert.equal(violations.length, 1);
  assert.match(violations[0].message, /^video-upload-expires-at changes a media expiry without syncing/);
});

test('a sync in the same file, or in an import up to two deep, makes the sink clean', () => {
  const same = `export async function f(store) {
    await store.updateUpload(id, 'ready', { expires_at: later });
    await syncMediaExpiry('video_upload', id, later);
  }`;
  assert.deepEqual(findViolations([scanSource(ROUTE, same)], []), []);

  const route = `import { retry } from '@/lib/a'; export async function f(s) { await s.rpc('retry_failed_slot', {}); }`;
  const a = `import { sync } from '@/lib/b'; export const retry = 1;`;
  const b = `export async function sync(id) { await syncSlotMediaExpiry(id); }`;
  const scans = [scanSource(ROUTE, route), scanSource('apps/web/lib/a.ts', a), scanSource('apps/web/lib/b.ts', b)];
  assert.deepEqual(findViolations(scans, []), []);

  const c = `import { sync } from '@/lib/b'; export const deeper = 1;`;
  const tooDeep = [
    scanSource(ROUTE, route.replace('@/lib/a', '@/lib/c')),
    scanSource('apps/web/lib/c.ts', c.replace('@/lib/b', '@/lib/a')),
    scanSource('apps/web/lib/a.ts', a),
    scanSource('apps/web/lib/b.ts', b),
  ];
  assert.equal(findViolations(tooDeep, []).length, 1);
});

test('an allowlisted sink passes, and a stale or dangling entry fails', () => {
  const text = `export async function f(s) { await s.rpc('retain_slot_media', {}); }`;
  const entry = {
    file: ROUTE,
    sink: 'retain-slot-media-rpc',
    kind: 'synced-by-caller',
    reason: 'every caller syncs the slot media alarms right after this call',
  };
  assert.deepEqual(findViolations([scanSource(ROUTE, text)], [entry]), []);

  const synced = `${text} export async function g() { await syncSlotMediaExpiry(id); }`;
  assert.match(findViolations([scanSource(ROUTE, synced)], [entry])[0].message, /stale allowlist entry/);
  assert.match(findViolations([], [entry])[0].message, /names no sink/);
});

test('allowlist entries need a known sink and kind, a real reason and no extra keys', () => {
  const good = { file: ROUTE, sink: 'retry-failed-slot-rpc', kind: 'no-alarm-needed', reason: 'the row is deleted in the same request' };
  assert.deepEqual(parseAllowlist([good]).errors, []);
  assert.equal(parseAllowlist([{ ...good, sink: 'other' }]).errors.length, 1);
  assert.equal(parseAllowlist([{ ...good, kind: 'other' }]).errors.length, 1);
  assert.equal(parseAllowlist([{ ...good, reason: 'short' }]).errors.length, 1);
  assert.equal(parseAllowlist([{ ...good, extra: 1 }]).errors.length, 1);
  assert.equal(parseAllowlist([good, good]).errors.length, 1);
  assert.match(parseAllowlist({}).errors[0], new RegExp(ALLOWLIST_PATH));
});

test('the repository passes', () => {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { sinks, violations } = run(root);
  assert.deepEqual(violations, []);
  assert.ok(sinks.length > 0);
});
