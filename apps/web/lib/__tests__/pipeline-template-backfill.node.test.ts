import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import { defaultPersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';

const root = findRepoRoot(import.meta.url);

interface Generator {
  renderTemplateLiterals: (graph: ReturnType<typeof defaultPersonaPipelineGraph>) => {
    nodesLiteral: string;
    edgesLiteral: string;
  };
  renderTemplateBlock: (graph: ReturnType<typeof defaultPersonaPipelineGraph>) => string;
  extractTemplateBlock: (sqlText: string) => string | null;
  checkMigrationText: (sqlText: string, graph: ReturnType<typeof defaultPersonaPipelineGraph>) => boolean;
}

const loadGenerator = async (): Promise<Generator> =>
  (await import(join(root, 'apps/web/scripts/generate-pipeline-template-backfill.mjs'))) as Generator;

function parseSqlJsonLiteral(literal: string): unknown {
  const body = literal.slice(1, literal.indexOf("'::jsonb"));
  return JSON.parse(body.replace(/''/g, "'")) as unknown;
}

describe('pipeline template backfill literals (142)', () => {
  it('renders the current default graph as SQL jsonb literals', async () => {
    const { renderTemplateLiterals } = await loadGenerator();
    const graph = defaultPersonaPipelineGraph();
    const { nodesLiteral, edgesLiteral } = renderTemplateLiterals(graph);
    expect(parseSqlJsonLiteral(nodesLiteral)).toEqual(graph.nodes);
    expect(parseSqlJsonLiteral(edgesLiteral)).toEqual(graph.edges);
  });

  it('pins the gated template shape the backfill installs', () => {
    const graph = defaultPersonaPipelineGraph();
    expect(graph.nodes.map((node) => node.id)).toEqual([
      'ideas',
      'approve-idea',
      'generate',
      'edit',
      'approve-cut',
      'schedule',
    ]);
    expect(graph.edges).toContainEqual({
      id: 'approve-cut-edit-reject',
      source: 'approve-cut',
      target: 'edit',
      kind: 'reject',
    });
  });

  it('embeds exactly the rendered block in migration 142', async () => {
    const { extractTemplateBlock, renderTemplateBlock } = await loadGenerator();
    const sqlText = readFileSync(
      join(root, 'supabase/migrations/142_persona-default-pipeline-backfill.sql'),
      'utf8',
    );
    expect(extractTemplateBlock(sqlText)).toBe(renderTemplateBlock(defaultPersonaPipelineGraph()));
  });

  it('declares each template literal exactly once in migration 142', () => {
    const sqlText = readFileSync(
      join(root, 'supabase/migrations/142_persona-default-pipeline-backfill.sql'),
      'utf8',
    );
    expect(sqlText.split('v_template_nodes constant').length - 1).toBe(1);
    expect(sqlText.split('v_template_edges constant').length - 1).toBe(1);
  });

  it('checkMigrationText accepts 142 and refuses a tampered literal', async () => {
    const { checkMigrationText } = await loadGenerator();
    const graph = defaultPersonaPipelineGraph();
    const sqlText = readFileSync(
      join(root, 'supabase/migrations/142_persona-default-pipeline-backfill.sql'),
      'utf8',
    );
    expect(checkMigrationText(sqlText, graph)).toBe(true);
    expect(checkMigrationText(sqlText.replace('"Ideator"', '"Tampered"'), graph)).toBe(false);
  });
});
