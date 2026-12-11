import { vi } from 'vitest';
import type { AlarmDeps } from '@/lib/dispatch/alarm-sync';

export type TableRows = Record<string, Record<string, Record<string, unknown> | undefined>>;

export function alarmHarness(tables: TableRows, options: { failWakeup?: boolean; readError?: string; now?: Date } = {}) {
  const wakeup = {
    set: vi.fn(async () => {
      if (options.failWakeup === true) throw new Error('worker down');
    }),
    cancel: vi.fn(async () => {
      if (options.failWakeup === true) throw new Error('worker down');
    }),
  };
  const warn = vi.fn();
  const from = vi.fn((table: string) => {
    let id = '';
    const chain = {
      select: () => chain,
      eq: (_column: string, value: string) => {
        id = value;
        return chain;
      },
      maybeSingle: async () =>
        options.readError === undefined
          ? { data: tables[table]?.[id] ?? null, error: null }
          : { data: null, error: { message: options.readError } },
    };
    return chain;
  });
  const deps: AlarmDeps = {
    supabase: { from } as never,
    wakeup,
    logger: { warn },
    clock: () => options.now ?? new Date('2030-01-01T00:00:00.000Z'),
  };
  return { deps, wakeup, warn, from };
}
