import { describe, expect, it, vi } from 'vitest';
import { ID_BATCH_SIZE, idBatches, mapIdBatches, readAllIds, type IdQuery } from '@/lib/supabase/id-batches';

const idAt = (index: number): string => `id-${String(index).padStart(6, '0')}`;
const idsUpTo = (total: number): string[] => Array.from({ length: total }, (_, index) => idAt(index));

function fakeTable(ids: string[], serverCap: number, onPage: (page: number) => void = () => undefined) {
  let pages = 0;
  const query = (): IdQuery => {
    let after = '';
    let limit = Number.POSITIVE_INFINITY;
    const builder: IdQuery = {
      gt: (_column, value) => {
        after = value;
        return builder;
      },
      order: () => builder,
      limit: (count) => {
        limit = count;
        return builder;
      },
      then: (onFulfilled, onRejected) => {
        const matching = ids.filter((id) => id > after).sort();
        const data = matching.slice(0, Math.min(limit, serverCap)).map((id) => ({ id }));
        pages += 1;
        onPage(pages);
        return Promise.resolve({ data, error: null, count: matching.length }).then(onFulfilled, onRejected);
      },
    };
    return builder;
  };
  return { query, pages: () => pages };
}

function fixedPage(page: Awaited<IdQuery>): () => IdQuery {
  return () => {
    const builder: IdQuery = {
      gt: () => builder,
      order: () => builder,
      limit: () => builder,
      then: (onFulfilled, onRejected) => Promise.resolve(page).then(onFulfilled, onRejected),
    };
    return builder;
  };
}

describe('readAllIds', () => {
  it('reads past the row cap of the server, each id once and in order', async () => {
    const table = fakeTable(idsUpTo(2500), 1000);
    expect(await readAllIds(table.query)).toEqual(idsUpTo(2500));
    expect(table.pages()).toBe(3);
  });

  it.each([0, 30, 1000])('asks once for %i rows', async (total) => {
    const table = fakeTable(idsUpTo(total), 1000);
    expect(await readAllIds(table.query)).toHaveLength(total);
    expect(table.pages()).toBe(1);
  });

  it('still reads everything when the server cap is lower than the page it asks for', async () => {
    expect(await readAllIds(fakeTable(idsUpTo(250), 100).query)).toEqual(idsUpTo(250));
  });

  it('skips no row when rows it already read are deleted between pages', async () => {
    const ids = idsUpTo(2500);
    const table = fakeTable(ids, 1000, (page) => {
      if (page === 1) ids.splice(0, 700);
    });
    expect(await readAllIds(table.query)).toEqual(idsUpTo(2500));
  });

  it('refuses a partial list when the page repeats the same window instead of advancing past the cursor', async () => {
    const page = { data: [{ id: 'a' }, { id: 'b' }], error: null, count: 4 };
    await expect(readAllIds(fixedPage(page))).rejects.toThrow('no progress');
  });

  it.each([
    ['the read fails', { data: null, error: { message: 'connection lost' }, count: null }, 'connection lost'],
    ['the total is missing', { data: [{ id: 'a' }], error: null, count: null }, 'without a total'],
    ['rows are announced but not returned', { data: [], error: null, count: 4 }, 'no rows'],
    ['a row has no id', { data: [{ id: null }], error: null, count: 1 }, 'unexpected shape'],
  ])('refuses a partial list when %s', async (_case, page, message) => {
    await expect(readAllIds(fixedPage(page))).rejects.toThrow(message);
  });
});

describe('idBatches', () => {
  it('splits the ids in order into batches that fit in one URL', () => {
    const batches = idBatches(idsUpTo(ID_BATCH_SIZE * 2 + 1));
    expect(batches.map((batch) => batch.length)).toEqual([ID_BATCH_SIZE, ID_BATCH_SIZE, 1]);
    expect(batches.flat()).toEqual(idsUpTo(ID_BATCH_SIZE * 2 + 1));
    expect(idBatches([])).toEqual([]);
  });
});

describe('mapIdBatches', () => {
  it('keeps the batch order and never runs more than a few batches at once', async () => {
    let running = 0;
    let peak = 0;
    const firsts = await mapIdBatches(idsUpTo(ID_BATCH_SIZE * 10), async (batch) => {
      running += 1;
      peak = Math.max(peak, running);
      await Promise.resolve();
      running -= 1;
      return batch[0];
    });
    expect(firsts).toEqual(Array.from({ length: 10 }, (_, index) => idAt(index * ID_BATCH_SIZE)));
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
  });

  it('fails as a whole and starts no further batch when one batch fails', async () => {
    const work = vi.fn(async () => {
      throw new Error('batch lost');
    });
    await expect(mapIdBatches(idsUpTo(ID_BATCH_SIZE * 10), work)).rejects.toThrow('batch lost');
    expect(work.mock.calls.length).toBeLessThanOrEqual(4);
  });
});
