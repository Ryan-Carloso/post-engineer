import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { legacyPromptKind, type PromptKind } from '@/lib/contracts/prompts';
import { parsePromptRef } from '@/lib/contracts/prompt-ref';
import { logger } from '@/lib/logger';
import { versionTitlesFor, type VersionTitleRow } from '@/lib/prompt-version-title';
import type { PostPromptFacts } from '@/lib/slot-detail';
import { UserPromptStoreError } from '@/lib/user-prompts';

type Db = SupabaseClient<Database>;

export interface PromptVersionRef {
  versionId: string;
  version: number;
  kind: PromptKind;
}

export async function currentUserPromptVersion(db: Db, promptId: string): Promise<PromptVersionRef> {
  const { data, error } = await db
    .from('prompt_versions')
    .select('id, version, kind')
    .eq('prompt_id', promptId)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error !== null) throw new UserPromptStoreError('current version', error);
  if (data === null) throw new UserPromptStoreError('current version', new Error(`prompt ${promptId} has no version`));
  const kind = legacyPromptKind((data as { kind?: unknown }).kind);
  return { versionId: data.id, version: data.version, kind };
}

const LEGACY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PromptFactsDb = SupabaseClient | { legacyOnly: () => SupabaseClient };

export async function readPostPromptFacts(db: PromptFactsDb, promptRef: string, viewerId: string): Promise<PostPromptFacts | null> {
  const parsed = parsePromptRef(promptRef);
  if (parsed !== null && parsed.kind !== 'legacy' && parsed.slug !== null && parsed.hash !== null) {
    return {
      slug: parsed.slug ?? promptRef,
      title: parsed.slug ?? promptRef,
      version: null,
      hash: parsed.hash,
      source: parsed.kind === 'official' ? 'official' : 'user',
    };
  }
  let versionId: string | null = null;
  if (parsed?.kind === 'legacy') versionId = parsed.legacyVersionId;
  else if (parsed === null && LEGACY_UUID.test(promptRef)) versionId = promptRef;
  if (versionId === null) return null;
  const client = 'legacyOnly' in db ? db.legacyOnly() : db;
  const { data, error } = await client
    .from('prompt_versions')
    .select('slug, title, version, source, owner_id, prompt_id')
    .eq('id', versionId)
    .maybeSingle();
  if (error !== null) {
    logger.error('[prompt-versions] post prompt lookup failed', error, { versionId, code: error.code });
    return null;
  }
  if (data === null) {
    logger.error('[prompt-versions] post prompt version missing', new Error(`prompt version ${versionId} not found`), { versionId });
    return null;
  }
  const row = data as VersionTitleRow & { version: number };
  if (row.source !== 'official' && row.source !== 'user') return null;
  const title = (await versionTitlesFor(client, [row], viewerId)).get(row);
  return { slug: row.slug, title: title === undefined ? row.slug : title, version: row.version, hash: null, source: row.source };
}
