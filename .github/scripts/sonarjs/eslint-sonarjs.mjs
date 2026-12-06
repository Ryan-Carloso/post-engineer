import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const COMPLEXITY_LIMIT = 15;
export const COMPLEXITY_RULE = 'sonarjs/cognitive-complexity';
export const MEASURE_ENV = 'SONARJS_MEASURE';
export const COMPLEXITY_BASELINE_PATH = path.join(HERE, 'complexity-baseline.json');
export const RULES_BASELINE_PATH = path.join(HERE, 'rules-baseline.json');

export const RULES_OFF = {
  'sonarjs/no-unused-vars': 'duplicates @typescript-eslint/no-unused-vars and ignores the `_` prefix convention',
  'sonarjs/void-use': 'the codebase marks fire-and-forget promises with `void` on purpose',
  'sonarjs/no-inverted-boolean-check': '`!(x > 0)` also rejects NaN; the suggested `x <= 0` does not',
  'sonarjs/no-hardcoded-ip': 'SSRF guards and rate-limit tests need literal IPs; CodeQL covers network security',
  'sonarjs/no-hardcoded-passwords': 'flags form field names such as passwordField; CodeQL js/hardcoded-credentials covers real secrets',
  'sonarjs/pseudo-random': 'Math.random only builds non-secret ids here; CodeQL js/insecure-randomness covers security use',
  'sonarjs/no-clear-text-protocols': 'only fires on http:// fixtures; CodeQL covers clear-text transmission',
  'sonarjs/publicly-writable-directories': 'only fires on os.tmpdir() in tests',
  'sonarjs/no-os-command-from-path': 'only fires on test helpers that run pnpm or psql',
};

export const TEST_RULES_OFF = {
  'sonarjs/no-nested-functions': 'describe, it and mock callbacks nest past five levels by design',
};

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function escapeGlob(file) {
  return file.replace(/[\\[\]{}()*?!+@]/g, '\\$&');
}

export function enabledRules(plugin) {
  const rules = {};
  for (const [rule, setting] of Object.entries(plugin.configs.recommended.rules)) {
    const severity = Array.isArray(setting) ? setting[0] : setting;
    if (severity === 'off' || severity === 0 || rule in RULES_OFF) continue;
    rules[rule] = setting;
  }
  return rules;
}

function off(rules) {
  return Object.fromEntries(Object.keys(rules).map((rule) => [rule, 'off']));
}

function appEntries(baseline, app) {
  const prefix = `apps/${app}/`;
  return Object.entries(baseline)
    .filter(([file]) => file.startsWith(prefix))
    .map(([file, value]) => [escapeGlob(file.slice(prefix.length)), value]);
}

export function sonarjsConfig({
  plugin,
  app,
  files,
  testFiles,
  ignores = [],
  complexityBaseline = readJson(COMPLEXITY_BASELINE_PATH),
  rulesBaseline = readJson(RULES_BASELINE_PATH),
  env = process.env,
}) {
  const measuring = env[MEASURE_ENV] === '1';
  const blocks = [
    {
      files,
      ignores,
      plugins: { sonarjs: plugin },
      rules: {
        ...enabledRules(plugin),
        ...off(RULES_OFF),
        [COMPLEXITY_RULE]: ['error', measuring ? 0 : COMPLEXITY_LIMIT],
      },
    },
    { files: testFiles, ignores, rules: off(TEST_RULES_OFF) },
  ];
  if (measuring) return blocks;
  for (const [file, limit] of appEntries(complexityBaseline, app)) {
    blocks.push({ files: [file], ignores, rules: { [COMPLEXITY_RULE]: ['error', limit] } });
  }
  for (const [file, counts] of appEntries(rulesBaseline, app)) {
    blocks.push({ files: [file], ignores, rules: off(counts) });
  }
  return blocks;
}
