import { z } from 'zod';

const ID_PAGE_SIZE = 1000;
export const ID_BATCH_SIZE = 100;
const PARALLEL_BATCHES = 4;

const IdRowsSchema = z.array(z.object({ id: z.string().min(1) }));

export interface IdQuery extends PromiseLike<{ data: unknown; error: { message: string } | null; count: number | null }> {
  gt(column: 'id', value: string): IdQuery;
  order(column: 'id'): IdQuery;
  limit(count: number): IdQuery;
}

function assertPageProgress(last: string | undefined, pageLast: string | undefined): void {
  if (last !== undefined && pageLast !== undefined && pageLast <= last) {
    throw new Error('id read made no progress past the cursor');
  }
}

export async function readAllIds(query: () => IdQuery): Promise<string[]> {
  const ids: string[] = [];
  for (;;) {
    const last = ids.at(-1);
    const rest = last === undefined ? query() : query().gt('id', last);
    const { data, error, count } = await rest.order('id').limit(ID_PAGE_SIZE);
    if (error) throw new Error(`id read failed: ${error.message}`, { cause: error });
    const rows = IdRowsSchema.safeParse(data);
    if (!rows.success) throw new Error('id read returned an unexpected shape');
    if (count === null) throw new Error('id read came back without a total');
    const page = rows.data.map((row) => row.id);
    assertPageProgress(last, page.at(-1));
    ids.push(...page);
    if (rows.data.length >= count) return ids;
    if (rows.data.length === 0) throw new Error(`id read returned no rows with ${count} left`);
  }
}

export function idBatches(ids: readonly string[]): string[][] {
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += ID_BATCH_SIZE) batches.push(ids.slice(start, start + ID_BATCH_SIZE));
  return batches;
}

export async function mapIdBatches<T>(ids: readonly string[], read: (batch: string[]) => Promise<T>): Promise<T[]> {
  const batches = idBatches(ids);
  const results: T[] = [];
  for (let start = 0; start < batches.length; start += PARALLEL_BATCHES) {
    results.push(...(await Promise.all(batches.slice(start, start + PARALLEL_BATCHES).map(read))));
  }
  return results;
}
