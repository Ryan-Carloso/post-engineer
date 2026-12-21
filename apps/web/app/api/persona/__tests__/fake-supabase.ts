import { vi } from 'vitest';

export interface FakeCall {
  table: string;
  ops: Array<{ method: string; args: unknown[] }>;
}

export type FakeResult = { data?: unknown; error?: { code: string; message: string } | null; count?: number | null };

export type FakeResolver = (call: FakeCall) => FakeResult;

export function fakeSupabase(resolve: FakeResolver) {
  const calls: FakeCall[] = [];
  const from = vi.fn((table: string) => {
    const call: FakeCall = { table, ops: [] };
    calls.push(call);
    const settle = () => {
      const result = resolve(call);
      return { data: result.data ?? null, error: result.error ?? null, count: result.count ?? null };
    };
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'insert', 'update', 'delete', 'eq', 'in', 'not', 'order', 'limit', 'lt', 'lte', 'gt', 'gte', 'is']) {
      builder[method] = (...args: unknown[]) => {
        call.ops.push({ method, args });
        return builder;
      };
    }
    for (const method of ['maybeSingle', 'single']) {
      builder[method] = async () => {
        call.ops.push({ method, args: [] });
        return settle();
      };
    }
    builder.then = (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
      Promise.resolve(settle()).then(onFulfilled, onRejected);
    return builder;
  });
  return { client: { from }, calls };
}

export function hasOp(call: FakeCall, method: string): boolean {
  return call.ops.some((op) => op.method === method);
}

export function opArgs(call: FakeCall, method: string): unknown[][] {
  return call.ops.filter((op) => op.method === method).map((op) => op.args);
}
