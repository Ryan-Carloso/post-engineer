import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { mapWithConcurrency } from '@/lib/concurrency';
import { isUuid } from '@/lib/schedule-slot-id';
import { isStorageObjectMissing } from '@/lib/storage/legacy-errors';
import { listR2Page } from '@/lib/storage/r2-list';
import { deleteR2Object } from '@/lib/storage/r2-objects';
import type { Database } from '@/lib/supabase/database.gen';

const DELETE_CONCURRENCY = 10;
const LEGACY_PAGE_SIZE = 1000;

interface LegacyFolder {
  bucket: string;
  path: string;
}

function r2Prefixes(userId: string): string[] {
  if (!isUuid(userId)) throw new Error('Account files need a user id');
  return [`${userId}/`, `personas/${userId}/`, `uploads/scheduled-media/${userId}/`];
}

function legacyFolders(userId: string): LegacyFolder[] {
  if (!isUuid(userId)) throw new Error('Account files need a user id');
  return [
    { bucket: 'videos', path: userId },
    { bucket: 'personas', path: userId },
    { bucket: 'uploads', path: `scheduled-media/${userId}` },
  ];
}

async function drain(
  label: string,
  list: () => Promise<string[]>,
  remove: (entries: string[]) => Promise<void>,
  checkTime: () => void,
): Promise<void> {
  let previous: string | null = null;
  for (;;) {
    checkTime();
    const entries = await list();
    if (entries.length === 0) return;
    const page = entries.join('\n');
    if (page === previous) throw new Error(`Deleting ${label} made no progress`);
    previous = page;
    await remove(entries);
  }
}

async function listLegacyFolder(supabase: SupabaseClient<Database>, folder: LegacyFolder) {
  const { data, error } = await supabase.storage.from(folder.bucket).list(folder.path, { limit: LEGACY_PAGE_SIZE });
  if (error === null) return data;
  if (isStorageObjectMissing(error)) return [];
  throw new Error(`legacy storage list failed: ${error.message}`);
}

async function drainLegacyFolder(
  supabase: SupabaseClient<Database>,
  folder: LegacyFolder,
  checkTime: () => void,
): Promise<void> {
  const pathOf = (name: string): string => `${folder.path}/${name}`;
  let folderNames = new Set<string>();
  const list = async (): Promise<string[]> => {
    const entries = await listLegacyFolder(supabase, folder);
    folderNames = new Set(entries.filter((entry) => entry.id === null).map((entry) => entry.name));
    return entries.map((entry) => entry.name);
  };
  const remove = async (names: string[]): Promise<void> => {
    for (const name of folderNames) await drainLegacyFolder(supabase, { ...folder, path: pathOf(name) }, checkTime);
    const files = names.filter((name) => !folderNames.has(name)).map(pathOf);
    if (files.length === 0) return;
    const { error } = await supabase.storage.from(folder.bucket).remove(files);
    if (error !== null) throw new Error(`legacy storage delete failed: ${error.message}`);
  };
  await drain(`the ${folder.bucket} bucket`, list, remove, checkTime);
}

export async function deleteAccountFiles(
  supabase: SupabaseClient<Database>,
  userId: string,
  checkTime: () => void,
): Promise<void> {
  for (const prefix of r2Prefixes(userId)) {
    const remove = async (keys: string[]): Promise<void> => {
      await mapWithConcurrency(keys, DELETE_CONCURRENCY, deleteR2Object);
    };
    await drain('stored files', () => listR2Page(prefix), remove, checkTime);
  }
  for (const folder of legacyFolders(userId)) await drainLegacyFolder(supabase, folder, checkTime);
}

export async function hasAccountFiles(supabase: SupabaseClient<Database>, userId: string): Promise<boolean> {
  const pages = await Promise.all([
    ...r2Prefixes(userId).map((prefix) => listR2Page(prefix)),
    ...legacyFolders(userId).map((folder) => listLegacyFolder(supabase, folder)),
  ]);
  return pages.some((page) => page.length > 0);
}
