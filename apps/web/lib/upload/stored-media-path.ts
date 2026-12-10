import type { StoredMediaRef } from '@/lib/publisher/publish-accounts';

function pathIsClean(path: string): boolean {
  if (path === '' || path.startsWith('/')) return false;
  return !path.split('/').some((part) => part === '' || part === '.' || part === '..');
}

export function storedPathBelongs(bucket: StoredMediaRef['bucket'], path: string, ownerUserId: string): boolean {
  if (!pathIsClean(path)) return false;
  return bucket === 'videos'
    ? path.startsWith(`${ownerUserId}/`)
    : path.startsWith(`scheduled-media/${ownerUserId}/`);
}

export function ownerScopedStoredRef(
  bucket: StoredMediaRef['bucket'],
  path: string,
  ownerUserId: string,
): StoredMediaRef | undefined {
  if (!storedPathBelongs(bucket, path, ownerUserId)) return undefined;
  return { bucket, path };
}
