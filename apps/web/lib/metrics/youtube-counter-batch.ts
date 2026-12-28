import type { MetricsCounters, MetricsTarget } from './post-metrics';

type FetchMany = (userId: string, accountId: string, videoIds: readonly string[]) => Promise<Map<string, MetricsCounters>>;
type FetchOne = (userId: string, target: MetricsTarget) => Promise<MetricsCounters>;

export interface CounterBatch {
  plan: (targets: readonly MetricsTarget[]) => void;
  fetch: FetchOne;
}

function videoIdBatches(targets: readonly MetricsTarget[], size: number): string[][] {
  const byAccount = new Map<string, Set<string>>();
  for (const target of targets) {
    if (target.provider !== 'youtube') continue;
    const ids = byAccount.get(target.accountId);
    if (ids === undefined) byAccount.set(target.accountId, new Set([target.externalId]));
    else ids.add(target.externalId);
  }
  return [...byAccount.values()].flatMap((ids) => {
    const all = [...ids];
    return Array.from({ length: Math.ceil(all.length / size) }, (_, index) => all.slice(index * size, (index + 1) * size));
  });
}

export function createCounterBatch(fetchMany: FetchMany, fetchOne: FetchOne, size: number): CounterBatch {
  const batchOf = new Map<string, string[]>();
  const reads = new Map<string, Promise<Map<string, MetricsCounters>>>();
  return {
    plan(targets) {
      for (const batch of videoIdBatches(targets, size)) {
        for (const id of batch) batchOf.set(id, batch);
      }
    },
    async fetch(userId, target) {
      const batch = target.provider === 'youtube' ? batchOf.get(target.externalId) : undefined;
      if (batch === undefined || batch.length < 2) return fetchOne(userId, target);
      const key = `${target.accountId}:${batch[0]}`;
      let read = reads.get(key);
      if (read === undefined) {
        read = fetchMany(userId, target.accountId, batch);
        reads.set(key, read);
      }
      const counters = (await read).get(target.externalId);
      if (counters === undefined) throw new Error('Video not found');
      return counters;
    },
  };
}
