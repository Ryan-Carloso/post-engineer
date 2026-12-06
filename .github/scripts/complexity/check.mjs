#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from '../cli/args.mjs';
import { BASELINE_PATH, COMPLEXITY_LIMIT, COMPLEXITY_RULE, MEASURE_ENV, readBaseline } from './eslint-complexity.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export const APPS = [
  { app: 'web', patterns: ['lib/', 'app/'] },
  { app: 'mcp', patterns: ['src/'] },
];

const SCORE = /from (\d+) to the \d+ allowed/;

export function scoresFromResults(results, repoRoot) {
  const scores = {};
  for (const result of results) {
    for (const message of result.messages) {
      if (message.ruleId !== COMPLEXITY_RULE) continue;
      const match = SCORE.exec(message.message);
      if (!match) throw new Error(`Unexpected ${COMPLEXITY_RULE} message: ${message.message}`);
      const file = path.relative(repoRoot, result.filePath).split(path.sep).join('/');
      scores[file] = Math.max(scores[file] ?? 0, Number(match[1]));
    }
  }
  return scores;
}

export function buildBaseline(scores, limit = COMPLEXITY_LIMIT) {
  return Object.fromEntries(
    Object.entries(scores)
      .filter(([, score]) => score > limit)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

export function tightenBaseline(baseline, scores, limit = COMPLEXITY_LIMIT) {
  const tightened = {};
  for (const [file, allowed] of Object.entries(baseline)) {
    const score = scores[file] ?? 0;
    if (score > limit) tightened[file] = Math.min(allowed, score);
  }
  return buildBaseline(tightened, limit);
}

export function compareBaseline(baseline, scores, limit = COMPLEXITY_LIMIT) {
  const problems = [];
  for (const [file, score] of Object.entries(scores)) {
    if (score <= limit) continue;
    const allowed = baseline[file];
    if (allowed === undefined) {
      problems.push(`${file}: a function has cognitive complexity ${score}, above the ${limit} limit. Split it into smaller functions.`);
    } else if (score > allowed) {
      problems.push(`${file}: cognitive complexity grew from ${allowed} to ${score}. Grandfathered files may not get more complex.`);
    }
  }
  for (const [file, allowed] of Object.entries(baseline)) {
    const score = scores[file] ?? 0;
    if (score <= limit) {
      problems.push(`${file}: now within the ${limit} limit. Remove it from the baseline.`);
    } else if (score < allowed) {
      problems.push(`${file}: cognitive complexity dropped from ${allowed} to ${score}. Lower its baseline entry to ${score}.`);
    }
  }
  return problems;
}

async function measureApp({ app, patterns }, repoRoot) {
  const appDir = path.join(repoRoot, 'apps', app);
  const requireFromApp = createRequire(path.join(appDir, 'package.json'));
  const { ESLint } = await import(pathToFileURL(requireFromApp.resolve('eslint')).href);
  const eslint = new ESLint({
    cwd: appDir,
    ruleFilter: ({ ruleId }) => ruleId === COMPLEXITY_RULE,
  });
  return scoresFromResults(await eslint.lintFiles(patterns), repoRoot);
}

export async function measure(repoRoot = REPO_ROOT) {
  process.env[MEASURE_ENV] = '1';
  const scores = {};
  for (const app of APPS) Object.assign(scores, await measureApp(app, repoRoot));
  return scores;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const scores = await measure();
  if (args.write === 'true') {
    const next = args.init === 'true' ? buildBaseline(scores) : tightenBaseline(readBaseline(), scores);
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`Wrote ${BASELINE_PATH}`);
    return;
  }
  const problems = compareBaseline(readBaseline(), scores);
  if (problems.length === 0) {
    console.log(`Cognitive complexity OK: new code stays at or under ${COMPLEXITY_LIMIT}, grandfathered files did not grow.`);
    return;
  }
  for (const problem of problems) console.log(`::error::${problem}`);
  console.log(`\n${problems.length} cognitive complexity problem(s). After a refactor, \`node .github/scripts/complexity/check.mjs --write\` lowers or removes grandfathered entries; it never adds a file or raises a limit.`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
