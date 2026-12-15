import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultPersonaPipelineGraph } from '../../../shared/contracts/persona-pipeline.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const MIGRATION_PATH = join(root, 'supabase/migrations/142_persona-default-pipeline-backfill.sql');

export const BLOCK_BEGIN = 'v_template_nodes constant jsonb :=';
export const BLOCK_END = "]'::jsonb;";

function sqlJsonLiteral(value) {
  return `'${JSON.stringify(value, null, 2).replace(/'/g, "''")}'::jsonb`;
}

export function renderTemplateLiterals(graph = defaultPersonaPipelineGraph()) {
  return {
    nodesLiteral: sqlJsonLiteral(graph.nodes),
    edgesLiteral: sqlJsonLiteral(graph.edges),
  };
}

export function renderTemplateBlock(graph = defaultPersonaPipelineGraph()) {
  const { nodesLiteral, edgesLiteral } = renderTemplateLiterals(graph);
  return [
    `  v_template_nodes constant jsonb := ${nodesLiteral};`,
    `  v_template_edges constant jsonb := ${edgesLiteral};`,
  ].join('\n');
}

export function extractTemplateBlock(sqlText) {
  const begin = sqlText.indexOf(BLOCK_BEGIN);
  if (begin === -1) return null;
  const lineStart = sqlText.lastIndexOf('\n', begin) + 1;
  const edgesBegin = sqlText.indexOf('v_template_edges constant jsonb :=', begin);
  if (edgesBegin === -1) return null;
  const end = sqlText.indexOf(BLOCK_END, edgesBegin);
  if (end === -1) return null;
  return sqlText.slice(lineStart, end + BLOCK_END.length);
}

export function checkMigrationText(sqlText, graph = defaultPersonaPipelineGraph()) {
  return extractTemplateBlock(sqlText) === renderTemplateBlock(graph);
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  if (process.argv.includes('--check')) {
    const sqlText = readFileSync(MIGRATION_PATH, 'utf8');
    if (!checkMigrationText(sqlText)) {
      console.error(
        `pipeline template literals in ${MIGRATION_PATH} drift from defaultPersonaPipelineGraph(); ` +
          'regenerate with: node --import ./apps/web/scripts/ts-loader.mjs apps/web/scripts/generate-pipeline-template-backfill.mjs',
      );
      process.exit(1);
    }
    console.log('pipeline template literals in 142 match defaultPersonaPipelineGraph()');
  } else {
    console.log(renderTemplateBlock());
  }
}
