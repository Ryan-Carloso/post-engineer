import type { RetentionPoint } from '@/lib/contracts/metrics';

const HOUR_MS = 3_600_000;
const VIDEO_FACTS_TTL_MS = 6 * HOUR_MS;
const CURVE_TTL_MS = HOUR_MS;
const MAX_ENTRIES = 1_000;

export interface RetentionVideoFacts {
  publishedAt: Date;
  durationSeconds: number | null;
}

export interface StoredRetentionCurve {
  points: RetentionPoint[];
  durationSeconds: number | null;
  startDate: string;
  endDate: string;
}

interface Entry<T> {
  value: T;
  expiresAt: number;
}

const videos = new Map<string, Entry<RetentionVideoFacts>>();
const curves = new Map<string, Entry<StoredRetentionCurve>>();

export function retentionKey(userId: string, accountId: string, videoId: string): string {
  return JSON.stringify([userId, accountId, videoId]);
}

function read<T>(store: Map<string, Entry<T>>, key: string, now: Date): T | null {
  const entry = store.get(key);
  if (entry === undefined) return null;
  if (entry.expiresAt > now.getTime()) return entry.value;
  store.delete(key);
  return null;
}

function write<T>(store: Map<string, Entry<T>>, key: string, value: T, expiresAt: number): void {
  store.delete(key);
  for (const oldest of store.keys()) {
    if (store.size < MAX_ENTRIES) break;
    store.delete(oldest);
  }
  store.set(key, { value, expiresAt });
}

export function storedVideoFacts(key: string, now: Date): RetentionVideoFacts | null {
  return read(videos, key, now);
}

export function storeVideoFacts(key: string, facts: RetentionVideoFacts, now: Date): void {
  write(videos, key, facts, now.getTime() + VIDEO_FACTS_TTL_MS);
}

export function storedCurve(key: string, now: Date): StoredRetentionCurve | null {
  return read(curves, key, now);
}

export function storeCurve(key: string, curve: StoredRetentionCurve, now: Date): void {
  write(curves, key, curve, now.getTime() + CURVE_TTL_MS);
}

export function __clearRetentionCacheForTests(): void {
  videos.clear();
  curves.clear();
}
