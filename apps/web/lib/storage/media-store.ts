import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { isStorageObjectMissing } from '@/lib/storage/legacy-errors';
import { presignR2Get } from '@/lib/storage/r2';
import { deleteR2Object, getR2Object, headR2Object, putR2Object } from '@/lib/storage/r2-objects';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { cachedSignedUrl, effectiveMinRemainingMs } from '@/lib/signed-url-cache';

export type MediaArea = 'personas' | 'uploads';

const KEY_PREFIX: Record<MediaArea, string> = { personas: 'personas/', uploads: 'uploads/' };
const DEFAULT_SERVICE_CLIENT_OWNER = {};

function legacyClient(client?: SupabaseClient): SupabaseClient {
  return client ?? createSupabaseServiceClient();
}

export function mediaKey(area: MediaArea, path: string): string {
  if (path === '' || path.startsWith('/') || path.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error(`Invalid ${area} media path: ${path}`);
  }
  return `${KEY_PREFIX[area]}${path}`;
}

export async function putMedia(area: MediaArea, path: string, bytes: Uint8Array, contentType: string): Promise<void> {
  await putR2Object(mediaKey(area, path), bytes, contentType);
}

export async function readMedia(area: MediaArea, path: string, client?: SupabaseClient): Promise<Uint8Array<ArrayBuffer> | null> {
  const response = await getR2Object(mediaKey(area, path));
  if (response !== null) return new Uint8Array(await response.arrayBuffer());
  const { data, error } = await legacyClient(client).storage.from(area).download(path);
  if (error === null) return new Uint8Array(await data.arrayBuffer());
  if (isStorageObjectMissing(error)) return null;
  throw Object.assign(new Error(`legacy storage download failed: ${error.message}`), { cause: error });
}

export async function removeMedia(
  area: MediaArea,
  paths: string[],
  client?: SupabaseClient,
): Promise<{ error: { message: string } | null }> {
  const r2Results = await Promise.allSettled(paths.map(async (path) => deleteR2Object(mediaKey(area, path))));
  const messages = r2Results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason instanceof Error ? result.reason.message : String(result.reason)] : [],
  );
  try {
    const { error } = await legacyClient(client).storage.from(area).remove(paths);
    if (error !== null) messages.push(`legacy bucket: ${error.message}`);
  } catch (error) {
    messages.push(`legacy bucket: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { error: messages.length === 0 ? null : { message: messages.join('; ') } };
}

function signingTime(stableForSeconds: number | undefined): Date {
  const now = Date.now();
  return new Date(stableForSeconds === undefined ? now : now - (now % (stableForSeconds * 1000)));
}

export async function signMediaReadUrl(
  area: MediaArea,
  path: string,
  ttlSeconds: number,
  client?: SupabaseClient,
  options: { minRemainingMs?: number; stableForSeconds?: number } = {},
): Promise<string> {
  const key = mediaKey(area, path);
  const owner = client ?? DEFAULT_SERVICE_CLIENT_OWNER;
  const minRemainingMs = effectiveMinRemainingMs(ttlSeconds, options.minRemainingMs);
  const signedAt = signingTime(options.stableForSeconds);
  const window = options.stableForSeconds === undefined ? 'now' : signedAt.getTime();
  return cachedSignedUrl(owner, `media:${area}:${key}:${ttlSeconds}:${minRemainingMs}:${window}`, ttlSeconds, async () => {
    if ((await headR2Object(key)) !== null) return presignR2Get(key, ttlSeconds, signedAt);
    const { data, error } = await legacyClient(client).storage.from(area).createSignedUrl(path, ttlSeconds);
    if (error !== null || data === null || !data.signedUrl) throw new Error(error?.message ?? 'no url');
    return data.signedUrl;
  }, minRemainingMs);
}
