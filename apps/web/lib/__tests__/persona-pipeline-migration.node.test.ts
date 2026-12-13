import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import { PIPELINE_ITEM_STATUSES } from '@/lib/contracts/persona-pipeline';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '113_persona-pipeline.sql'), 'utf8');
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');
const ci = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8')) as {
  tables: Record<string, {
    rls: boolean;
    columns: Array<{ name: string; type: string; default: string | null; notNull: boolean }>;
    constraints: Record<string, string>;
  }>;
};

const CLAIM_PREDICATE = [
  "item.status = 'ready'",
  "or (item.status = 'claimed' and (item.claim_expires_at is null or item.claim_expires_at <= p_now))",
].join('\n        ');

describe('supabase/migrations/113_persona-pipeline.sql', () => {
  it('re-checks the claim predicate in the locked update, not only in the select', () => {
    expect(sql.split(CLAIM_PREDICATE).length - 1).toBe(2);
    expect(sql).toContain('for update skip locked');
    expect(sql).toContain("raise exception 'pipeline item claim conflict' using errcode = 'PT409'");
  });

  it('reads the claim lease from the pipeline version stored on the item', () => {
    expect(sql).toContain("coalesce((node->'config'->>'claimLeaseMinutes')::integer, 15)");
    expect(sql).toContain('pipeline.version = v_version');
    expect(sql).toContain('p_now + make_interval(mins => v_lease)');
  });

  it('fails an item once the reject loop count passes the cap', () => {
    expect(sql).toContain('if v_next_loop > v_max_loops then');
    expect(sql).toContain("set status = 'failed'");
    expect(sql).toContain("coalesce((node->'config'->>'maxLoops')::integer, 3)");
  });

  it('is listed in the migration README and exercised by CI', () => {
    expect(readme).toContain('`migrations/113_persona-pipeline.sql`');
    expect(ci).toContain('scripts/db/check-persona-pipeline.sql');
  });

  it('matches the schema snapshot', () => {
    const items = snapshot.tables.persona_pipeline_items;
    expect(items.rls).toBe(true);
    expect(items.columns.map((column) => column.name)).toEqual([
      'id',
      'user_id',
      'persona_id',
      'pipeline_version',
      'node_id',
      'status',
      'claim_expires_at',
      'loop_count',
      'reject_comments',
      'output',
      'created_at',
      'updated_at',
      'pipeline_id',
      'parent_item_id',
    ]);
    expect(items.columns.find((column) => column.name === 'status')?.default).toBe("'ready'::text");
    expect(items.columns.find((column) => column.name === 'reject_comments')?.default).toBe("'[]'::jsonb");
    expect(items.constraints.persona_pipeline_items_status_check).toContain(
      PIPELINE_ITEM_STATUSES.map((status) => `'${status}'::text`).join(', '),
    );
    expect(items.constraints.persona_pipeline_items_pipeline_id_fkey).toContain('ON DELETE CASCADE');
    expect(items.constraints.persona_pipeline_items_parent_item_id_fkey).toContain('ON DELETE SET NULL');
    const graphs = snapshot.tables.persona_pipelines;
    expect(graphs.rls).toBe(true);
    expect(graphs.constraints.persona_pipelines_persona_slug_version_key).toBe('UNIQUE (persona_id, slug, version)');
    expect(graphs.constraints.persona_pipelines_nodes_array_check).toContain("jsonb_typeof(nodes) = 'array'");
  });
});
