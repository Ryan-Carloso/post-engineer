import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const COMPLEXITY_LIMIT = 15;
export const COMPLEXITY_RULE = 'sonarjs/cognitive-complexity';
export const MEASURE_ENV = 'COGNITIVE_COMPLEXITY_MEASURE';
export const BASELINE_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'baseline.json');

export function readBaseline(file = BASELINE_PATH) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function escapeGlob(file) {
  return file.replace(/[\\[\]{}()*?!+@]/g, '\\$&');
}

export function complexityConfig({ plugin, app, files, ignores = [], baseline = readBaseline(), env = process.env }) {
  if (env[MEASURE_ENV] === '1') {
    return [{ files, ignores, plugins: { sonarjs: plugin }, rules: { [COMPLEXITY_RULE]: ['error', 0] } }];
  }
  const prefix = `apps/${app}/`;
  const overrides = Object.entries(baseline)
    .filter(([file]) => file.startsWith(prefix))
    .map(([file, limit]) => ({
      files: [escapeGlob(file.slice(prefix.length))],
      ignores,
      rules: { [COMPLEXITY_RULE]: ['error', limit] },
    }));
  return [
    { files, ignores, plugins: { sonarjs: plugin }, rules: { [COMPLEXITY_RULE]: ['error', COMPLEXITY_LIMIT] } },
    ...overrides,
  ];
}
