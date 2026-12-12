import { describe, expect, it, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import { resolve as resolvePath } from 'node:path';

import { fakeSupabase, uuid } from '@/lib/dispatch/__tests__/backfill-fake';
import { formatReport, main, parseArgs, USAGE, type BackfillRuntime } from '../backfill-dispatch';
import { resolve } from '../ts-resolve.mjs';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const WAKEUP_ENV = { PUBLISH_DISPATCH: 'wakeup' } as unknown as NodeJS.ProcessEnv;

function runtime() {
  const { client } = fakeSupabase({
    tables: {
      scheduled_posts: [
        { id: uuid(1), status: 'ready', dispatch_at: '2026-12-12T12:00:00.000Z', dispatch_version: 2 },
      ],
    },
    rpc: () => ({ data: null, error: { message: 'no rpc expected' } }),
  });
  const wakeup = { set: vi.fn(async () => undefined), cancel: vi.fn(async () => undefined) };
  const factory = vi.fn(() => wakeup);
  const value: BackfillRuntime = { supabase: () => client as never, wakeup: factory, clock: () => NOW };
  return { value, wakeup, factory };
}

describe('backfill-dispatch arguments', () => {
  it('reads --dry-run and --batch-size and refuses anything else', () => {
    expect(parseArgs([])).toEqual({ dryRun: false, batchSize: 100 });
    expect(parseArgs(['--dry-run', '--batch-size', '25'])).toEqual({ dryRun: true, batchSize: 25 });
    expect(() => parseArgs(['--batch-size', '0'])).toThrow(/whole number/);
    expect(() => parseArgs(['--batch-size'])).toThrow(/whole number/);
    expect(() => parseArgs(['--apply'])).toThrow('unknown argument --apply');
    expect(USAGE).toContain('--dry-run');
  });

  it('prints counts per phase', () => {
    const counts = { found: 3, scheduled: 2, cleared: 0, failed: 1 };
    const report = { slots: counts, uploads: counts, slotImages: counts, tokens: counts, metrics: counts };
    expect(formatReport(report, false)).toContain('slots: 3 found, 2 set, 0 cleared, 1 failed');
    expect(formatReport(report, true)).toContain('Dry run: no alarm was changed.\nslots: 3 would be set');
  });
});

describe('backfill-dispatch main', () => {
  it('refuses to set alarms unless the deployment dispatches by wake-up', async () => {
    const rt = runtime();
    await expect(main([], {} as NodeJS.ProcessEnv, () => undefined, rt.value)).rejects.toThrow(/PUBLISH_DISPATCH=wakeup/);
    expect(rt.factory).not.toHaveBeenCalled();
  });

  it('counts without a Worker in a dry run', async () => {
    const rt = runtime();
    const lines: string[] = [];
    expect(await main(['--dry-run'], {} as NodeJS.ProcessEnv, (line) => lines.push(line), rt.value)).toBe(0);
    expect(rt.factory).not.toHaveBeenCalled();
    expect(lines.at(-1)).toContain('slots: 1 would be set');
  });

  it('sets the alarms and exits 1 when one failed', async () => {
    const rt = runtime();
    const lines: string[] = [];
    expect(await main([], WAKEUP_ENV, (line) => lines.push(line), rt.value)).toBe(0);
    expect(rt.wakeup.set).toHaveBeenCalledWith(`slot:${uuid(1)}`, new Date('2026-12-12T12:00:00.000Z'), 2);
    rt.wakeup.set.mockRejectedValueOnce(new Error('worker down'));
    expect(await main([], WAKEUP_ENV, (line) => lines.push(line), rt.value)).toBe(1);
    expect(lines.some((line) => line.includes('worker down'))).toBe(true);
  });
});

describe('ts-resolve', () => {
  const scriptsDir = resolvePath(__dirname, '..');
  const parentURL = pathToFileURL(resolvePath(scriptsDir, 'backfill-dispatch.ts')).href;
  const next = vi.fn(async (specifier: string) => {
    if (specifier === 'next/server') throw new Error('not found');
    return { url: `resolved:${specifier}` };
  });

  it('maps @/ aliases and extensionless relative imports to the TypeScript source', async () => {
    const alias = await resolve('@/lib/dispatch/backfill', { parentURL }, next);
    expect(alias.url).toBe(pathToFileURL(resolvePath(scriptsDir, '../lib/dispatch/backfill.ts')).href);
    const relative = await resolve('./backfill-dispatch', { parentURL }, next);
    expect(relative.url).toBe(parentURL);
  });

  it('empties server-only and retries a bare subpath with .js', async () => {
    expect((await resolve('server-only', { parentURL }, next)).url).toMatch(/server-only\/empty\.js$/);
    expect((await resolve('next/server', { parentURL }, next)).url).toBe('resolved:next/server.js');
    expect((await resolve('zod', { parentURL }, next)).url).toBe('resolved:zod');
    await expect(resolve('./missing.mjs', { parentURL: 'file:///x.mjs' }, async () => {
      throw new Error('gone');
    })).rejects.toThrow('gone');
  });
});
