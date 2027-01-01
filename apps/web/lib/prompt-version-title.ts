import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';

export interface VersionTitleRow {
  slug: string;
  title: string;
  source: string;
  owner_id: string | null;
  prompt_id: string | null;
}

async function currentPublicTitles(db: SupabaseClient, promptIds: readonly string[]): Promise<Map<string, string>> {
  if (promptIds.length === 0) return new Map();
  const { data, error } = await db.from('user_prompts').select('id, title').eq('visibility', 'public').in('id', promptIds);
  if (error !== null) {
    logger.error('[prompt-version-title] current titles lookup failed', error, { code: error.code, prompts: promptIds.length });
    return new Map();
  }
  return new Map(data.map((prompt: { id: string; title: string }) => [prompt.id, prompt.title]));
}

export async function versionTitlesFor<Row extends VersionTitleRow>(
  db: SupabaseClient,
  rows: readonly Row[],
  viewerId: string,
): Promise<Map<Row, string>> {
  const foreign = rows.filter((row) => row.source === 'user' && row.owner_id !== viewerId);
  const promptIds = [...new Set(foreign.map((row) => row.prompt_id).filter((id): id is string => id !== null))];
  const current = await currentPublicTitles(db, promptIds);
  const titles = new Map(rows.map((row) => [row, row.title]));
  for (const row of foreign) {
    const title = row.prompt_id === null ? undefined : current.get(row.prompt_id);
    titles.set(row, title === undefined ? row.slug : title);
  }
  return titles;
}
