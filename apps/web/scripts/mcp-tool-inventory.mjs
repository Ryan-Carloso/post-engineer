import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const NO_ACTION_TOOLS = [];

export const SPECS_TO_TOOL = {
  'intent-pipeline.ts:PIPELINE_READ_SPECS': 'pipeline_posts',
  'intent-pipeline.ts:PIPELINE_WRITE_SPECS': 'pipeline_posts_write',
  'intent-accounts.ts:ACCOUNTS_READ_SPECS': 'accounts',
  'intent-accounts.ts:ACCOUNTS_WRITE_SPECS': 'accounts_write',
  'intent-experiments.ts:READ_SPECS': 'experiments',
  'intent-experiments.ts:WRITE_SPECS': 'experiments_write',
  'intent-content.ts:PUBLISH_SPECS': 'publish_video',
  'intent-library.ts:SCHEDULE_READ_SPECS': 'schedules',
  'intent-library.ts:SCHEDULE_WRITE_SPECS': 'schedules_write',
  'intent-library.ts:POSTS_SPECS': 'posts',
  'intent-library.ts:INSIGHTS_SPECS': 'insights',
  'intent-personas.ts:PERSONAS_READ_SPECS': 'personas',
  'intent-personas.ts:PERSONAS_WRITE_SPECS': 'personas_write',
  'intent-personas.ts:MEDIA_SPECS': 'persona_media',
  'intent-persona-personality.ts:PERSONALITY_READ_SPECS': 'persona_personality',
  'intent-persona-personality.ts:PERSONALITY_WRITE_SPECS': 'persona_personality_write',
  'intent-persona-memory.ts:MEMORY_READ_SPECS': 'persona_memory',
  'intent-persona-memory.ts:MEMORY_WRITE_SPECS': 'persona_memory_write',
  'intent-scripts.ts:SCRIPTS_READ_SPECS': 'scripts',
  'intent-scripts.ts:SCRIPTS_WRITE_SPECS': 'scripts_write',
  'intent-tool-config.ts:TOOL_CONFIG_READ_SPECS': 'tool_config',
  'intent-tool-config.ts:TOOL_CONFIG_WRITE_SPECS': 'tool_config_write',
  'tools-prompts.ts:PROMPTS_READ_SPECS': 'prompts',
  'tools-prompts.ts:PROMPTS_WRITE_SPECS': 'prompts_write',
  'intent-live.ts:LIVE_READ_SPECS': 'live',
  'intent-live.ts:LIVE_WRITE_SPECS': 'live_write',
};

const TOOL_REGISTRATION = /(?:server\.tool\(\s*|registerActionTool\(\s*server\s*,\s*)(['"])([a-z_]+)\1/g;
const ASSIGNMENT_OPEN_BRACE = /\s*=\s*\{/y;
const SPECS_SPREAD = /\.\.\.([A-Z_]+_SPECS)\b/g;
const SPEC_KEY = /(?:^|[{,])\s*([a-z][a-z_]*)\s*:/gm;

function sourceFiles(dir, prefix = '') {
  const files = [];
  for (const entry of readdirSync(join(dir, prefix))) {
    const relative = prefix === '' ? entry : join(prefix, entry);
    if (statSync(join(dir, relative)).isDirectory()) {
      if (entry === '__tests__') continue;
      files.push(...sourceFiles(dir, relative));
    } else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) {
      files.push(relative);
    }
  }
  return files.sort();
}

function mcpSrcDir(repoRoot) {
  return join(repoRoot, 'apps', 'mcp', 'src');
}

function readSource(repoRoot, file) {
  return readFileSync(join(mcpSrcDir(repoRoot), file), 'utf8');
}

function findSpecsObjectBrace(source, constName) {
  const marker = `const ${constName}`;
  let from = 0;
  for (;;) {
    const at = source.indexOf(marker, from);
    if (at === -1) return -1;
    let cursor = at + marker.length;
    from = cursor;
    if (source[cursor] === ':') {
      cursor = source.indexOf('=', cursor);
      if (cursor === -1) return -1;
    } else if (source[cursor] !== ' ' && source[cursor] !== '=') {
      continue;
    }
    ASSIGNMENT_OPEN_BRACE.lastIndex = cursor;
    const assignment = ASSIGNMENT_OPEN_BRACE.exec(source);
    if (assignment !== null) return cursor + assignment[0].length - 1;
  }
}

function topLevelObjectBody(source, openBrace) {
  let depth = 0;
  let body = '';
  for (let i = openBrace; i < source.length; i += 1) {
    const char = source[i];
    if (char === '{' || char === '(' || char === '[') depth += 1;
    if (depth === 1) body += char;
    if (char === '}' || char === ')' || char === ']') {
      depth -= 1;
      if (depth === 0) return body;
    }
  }
  throw new Error('unterminated SPECS object');
}

export function specKeys(repoRoot, file, constName) {
  const source = readSource(repoRoot, file);
  const openBrace = findSpecsObjectBrace(source, constName);
  if (openBrace === -1) throw new Error(`${constName} not found in ${file}`);
  const body = topLevelObjectBody(source, openBrace);
  const keys = [...body.matchAll(SPEC_KEY)].map((match) => match[1]);
  for (const spread of body.matchAll(SPECS_SPREAD)) {
    const owner = sourceFiles(mcpSrcDir(repoRoot)).find(
      (candidate) => findSpecsObjectBrace(readSource(repoRoot, candidate), spread[1]) !== -1,
    );
    if (owner === undefined) throw new Error(`${spread[1]} spread in ${constName} not found`);
    keys.push(...specKeys(repoRoot, owner, spread[1]));
  }
  return keys;
}

export function registeredToolNames(repoRoot) {
  const names = new Set();
  for (const file of sourceFiles(mcpSrcDir(repoRoot))) {
    for (const match of readSource(repoRoot, file).matchAll(TOOL_REGISTRATION)) {
      names.add(match[2]);
    }
  }
  return [...names].sort();
}

export function registeredToolActions(repoRoot) {
  const actions = {};
  for (const [key, tool] of Object.entries(SPECS_TO_TOOL)) {
    const [file, constName] = key.split(':');
    actions[tool] = specKeys(repoRoot, file, constName);
  }
  for (const tool of NO_ACTION_TOOLS) actions[tool] = [];
  return actions;
}
