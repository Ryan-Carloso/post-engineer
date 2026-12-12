import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { ALLOWLIST_PATH, findViolations, parseAllowlist, run } from './check.mjs';
import { scanSource } from './scan.mjs';

const ROUTE = 'apps/web/app/api/x/route.ts';

function kinds(file, text) {
  return scanSource(file, text).sinks.map((sink) => sink.kind);
}

test('inserts, upserts, deletes, dispatch-column updates and slot-writing RPCs are sinks', () => {
  const text = `
    export async function write(supabase, patch) {
      await supabase.from('scheduled_posts').insert({ id, status: 'ready' });
      await (supabase.from('scheduled_posts' as never) as any).upsert(rows);
      await supabase.from('scheduled_posts').delete().eq('id', id);
      await supabase.from('scheduled_posts').update({ status: 'cancelled' }).eq('id', id);
      await supabase.from('scheduled_posts').update({ slot_at: later });
      await supabase.from('scheduled_posts').update({ 'publish_not_before': later });
      await supabase.from('scheduled_posts').update({ ...patch });
      await supabase.from('scheduled_posts').update(patch);
      await supabase.rpc('delete_slot_if_not_last', { p_slot_id: id });
      await supabase.rpc('retry_failed_slot', { p_slot_id: id });
    }
  `;
  assert.deepEqual(kinds(ROUTE, text), [
    'slot-insert',
    'slot-insert',
    'slot-delete',
    'slot-update',
    'slot-update',
    'slot-update',
    'slot-update',
    'slot-update',
    'slot-rpc',
    'slot-rpc',
  ]);
});

test('reads, other columns, other tables and other RPCs are not sinks', () => {
  const text = `
    export async function write(supabase) {
      await supabase.from('scheduled_posts').select('id').eq('status', 'ready');
      await supabase.from('scheduled_posts').update({ title: 'x', media_expires_at: null });
      await supabase.from('schedules').update({ status: 'cancelled' });
      await supabase.from('schedules').delete().eq('id', id);
      await supabase.rpc('retain_slot_media', { p_slot_id: id });
    }
  `;
  assert.deepEqual(kinds(ROUTE, text), []);
});

test('a write without a sync in the same function is a violation that names the function', () => {
  const text = `
    export async function write(supabase) {
      await supabase.from('scheduled_posts').update({ status: 'ready' }).eq('id', id);
    }
    export async function other() { await syncSlotDispatch(id); }
  `;
  const violations = findViolations([scanSource(ROUTE, text)], []);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].line, 3);
  assert.match(violations[0].message, /^slot-update in write writes a scheduled_posts row/);
});

test('a sync in the same function makes the sink clean, for one slot or a batch', () => {
  const one = `export async function f(s) {
    const { error } = await s.from('scheduled_posts').delete().eq('id', id);
    if (!error) await syncSlotDispatch(id);
  }`;
  assert.deepEqual(findViolations([scanSource(ROUTE, one)], []), []);
  const many = `const f = async (s) => {
    const { data } = await s.from('scheduled_posts').insert(rows).select('id');
    await syncSlotsDispatch(data.map((row) => row.id));
  };`;
  assert.deepEqual(findViolations([scanSource(ROUTE, many)], []), []);
});

test('a sync before the write does not count, because it arms the old time', () => {
  const text = `
    export async function write(supabase) {
      await syncSlotDispatch(id);
      await supabase.from('scheduled_posts').update({ slot_at: later }).eq('id', id);
    }
  `;
  const violations = findViolations([scanSource(ROUTE, text)], []);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].line, 4);
});

test('a sink at module level is never synced', () => {
  const sinks = scanSource(ROUTE, `await supabase.from('scheduled_posts').delete(); syncSlotDispatch(id);`).sinks;
  assert.equal(sinks.length, 1);
  assert.equal(sinks[0].scope, '(module)');
  assert.equal(sinks[0].synced, false);
});

test('an allowlisted sink passes, and a stale or dangling entry fails', () => {
  const text = `export async function f(s) { await s.rpc('retry_failed_slot', {}); }`;
  const entry = {
    file: ROUTE,
    sink: 'slot-rpc',
    kind: 'synced-by-caller',
    reason: 'every caller syncs the slot alarm right after this call',
  };
  assert.deepEqual(findViolations([scanSource(ROUTE, text)], [entry]), []);

  const synced = `export async function f(s) { await s.rpc('retry_failed_slot', {}); await syncSlotDispatch(id); }`;
  assert.match(findViolations([scanSource(ROUTE, synced)], [entry])[0].message, /stale allowlist entry/);
  assert.match(findViolations([], [entry])[0].message, /names no sink/);
});

test('allowlist entries need a known sink and kind, a real reason and no extra keys', () => {
  const good = { file: ROUTE, sink: 'slot-update', kind: 'interval-scheduler', reason: 'only the interval tick runs this update' };
  assert.deepEqual(parseAllowlist([good]).errors, []);
  assert.equal(parseAllowlist([{ ...good, sink: 'other' }]).errors.length, 1);
  assert.equal(parseAllowlist([{ ...good, kind: 'other' }]).errors.length, 1);
  assert.equal(parseAllowlist([{ ...good, reason: 'short' }]).errors.length, 1);
  assert.equal(parseAllowlist([{ ...good, extra: 1 }]).errors.length, 1);
  assert.equal(parseAllowlist([{ ...good, file: 'apps/web/app/api/x/__tests__/route.test.ts' }]).errors.length, 1);
  assert.equal(parseAllowlist([good, good]).errors.length, 1);
  assert.match(parseAllowlist({}).errors[0], new RegExp(ALLOWLIST_PATH));
});

test('the repository passes', () => {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { sinks, violations } = run(root);
  assert.deepEqual(violations, []);
  assert.ok(sinks.length > 0);
});
