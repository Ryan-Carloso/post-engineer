import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import { PERSONA_BIBLE_VERSION_ORIGINS } from '@/lib/contracts/persona-bible';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '191_persona-bible-version-origin.sql'), 'utf8');
const SIGNATURE = 'public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer, text, uuid)';

describe('supabase/migrations/191_persona-bible-version-origin.sql', () => {
  it('adds the server-set origin columns and guards both constraints', () => {
    expect(sql).toContain('add column if not exists origin text;');
    expect(sql).toContain('add column if not exists proposal_id uuid;');
    expect(sql).toContain("conname = 'persona_bible_versions_origin_check'");
    expect(sql).toContain("conname = 'persona_bible_versions_origin_shape_check'");
    expect(sql).toContain("check (origin in ('direct', 'proposal_owner', 'proposal_auto', 'rollback'))");
    expect(sql).toContain("alter column origin set default 'direct';");
    expect(sql).toContain('alter column origin set not null;');
  });

  it('matches the contract origin list', () => {
    const origins = PERSONA_BIBLE_VERSION_ORIGINS.map((origin) => `'${origin}'`).join(', ');
    expect(sql).toContain(`check (origin in (${origins}))`);
    expect(sql).toContain("if p_origin is null or p_origin not in ('direct', 'proposal_owner', 'proposal_auto', 'rollback') then");
  });

  it('backfills the origin from the restore and the applying proposal, never from the reason', () => {
    expect(sql).toContain('pr.applied_version = v.version');
    expect(sql).toContain("case when v.restored_from is not null then 'rollback' else 'direct' end");
    expect(sql).not.toContain('approved by owner');
  });

  it('validates the origin shape in the locked save and grants it to the service role only', () => {
    expect(sql).toContain('p_origin text,');
    expect(sql).toContain('p_proposal_id uuid');
    expect(sql).toContain("raise exception 'a direct save takes no proposal or restored version' using errcode = 'PT400';");
    expect(sql).toContain("raise exception 'proposal not found for this persona' using errcode = 'PT400';");
    expect(sql).toContain(`revoke execute on function ${SIGNATURE} from authenticated;`);
    expect(sql.match(/grant execute on function [^;]+;/g)).toContain(`grant execute on function ${SIGNATURE} to service_role;`);
    expect(sql).toContain('drop function if exists public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer);');
  });

  it('derives the proposal origin from the decider in decide_persona_bible_proposal', () => {
    expect(sql).toContain("case when p_decided_by = 'owner' then 'proposal_owner' else 'proposal_auto' end");
    expect(sql).toContain('v_proposal.id\n  ) as saved;');
  });

  it('keeps the unchanged-bible shortcut for direct saves only, so a proposal apply always records its origin', () => {
    expect(sql).toContain("if p_origin = 'direct' and p_restored_from is null and p_reason is null and p_evidence_post_ids is null and v_newest_version is not null and v_newest_bible = p_bible then");
  });

  it('prunes the oldest versions above the newest 30 inside the same locked save', () => {
    expect(sql).toContain('order by recent.version desc');
    expect(sql.match(/limit 30/g)).toHaveLength(2);
    expect(sql).toContain('delete from public.persona_bible_versions as existing');
  });
});
