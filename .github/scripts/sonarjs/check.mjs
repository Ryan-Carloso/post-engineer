#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from '../cli/args.mjs';
import {
  COMPLEXITY_BASELINE_PATH,
  COMPLEXITY_LIMIT,
  COMPLEXITY_RULE,
  MEASURE_ENV,
  RULES_BASELINE_PATH,
  readJson,
} from './eslint-sonarjs.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export const APPS = [
  { app: 'web', patterns: ['lib/', 'app/'] },
  { app: 'mcp', patterns: ['src/'] },
];

const SCORE = /from (\d+) to the \d+ allowed/;

function sortedObject(entries) {
  return Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)));
}

export function measurementsFromResults(results, repoRoot) {
  const scores = {};
  const counts = {};
  for (const result of results) {
    const file = path.relative(repoRoot, result.filePath).split(path.sep).join('/');
    for (const message of result.messages) {
      if (!message.ruleId?.startsWith('sonarjs/')) continue;
      if (message.ruleId === COMPLEXITY_RULE) {
        const match = SCORE.exec(message.message);
        if (!match) throw new Error(`Unexpected ${COMPLEXITY_RULE} message: ${message.message}`);
        scores[file] = Math.max(scores[file] ?? 0, Number(match[1]));
      } else {
        counts[file] ??= {};
        counts[file][message.ruleId] = (counts[file][message.ruleId] ?? 0) + 1;
      }
    }
  }
  return { scores, counts };
}

export function buildComplexityBaseline(scores, limit = COMPLEXITY_LIMIT) {
  return sortedObject(Object.entries(scores).filter(([, score]) => score > limit));
}

export function tightenComplexityBaseline(baseline, scores, limit = COMPLEXITY_LIMIT) {
  const tightened = {};
  for (const [file, allowed] of Object.entries(baseline)) {
    const score = scores[file] ?? 0;
    if (score > limit) tightened[file] = Math.min(allowed, score);
  }
  return buildComplexityBaseline(tightened, limit);
}

export function compareComplexityBaseline(baseline, scores, limit = COMPLEXITY_LIMIT) {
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
      problems.push(`${file}: now within the ${limit} complexity limit. Remove it from complexity-baseline.json.`);
    } else if (score < allowed) {
      problems.push(`${file}: cognitive complexity dropped from ${allowed} to ${score}. Lower its complexity-baseline.json entry to ${score}.`);
    }
  }
  return problems;
}

export function buildRulesBaseline(counts) {
  return sortedObject(
    Object.entries(counts)
      .map(([file, rules]) => [file, sortedObject(Object.entries(rules).filter(([, count]) => count > 0))])
      .filter(([, rules]) => Object.keys(rules).length > 0),
  );
}

export function tightenRulesBaseline(baseline, counts) {
  const tightened = {};
  for (const [file, rules] of Object.entries(baseline)) {
    for (const [rule, allowed] of Object.entries(rules)) {
      const count = counts[file]?.[rule] ?? 0;
      if (count === 0) continue;
      tightened[file] ??= {};
      tightened[file][rule] = Math.min(allowed, count);
    }
  }
  return buildRulesBaseline(tightened);
}

export function compareRulesBaseline(baseline, counts) {
  const problems = [];
  for (const [file, rules] of Object.entries(counts)) {
    for (const [rule, count] of Object.entries(rules)) {
      const allowed = baseline[file]?.[rule];
      if (allowed === undefined) {
        problems.push(`${file}: ${count} new ${rule} finding(s). Run eslint on the file and fix them.`);
      } else if (count > allowed) {
        problems.push(`${file}: ${rule} grew from ${allowed} to ${count}. Grandfathered findings may not grow.`);
      }
    }
  }
  for (const [file, rules] of Object.entries(baseline)) {
    for (const [rule, allowed] of Object.entries(rules)) {
      const count = counts[file]?.[rule] ?? 0;
      if (count === 0) {
        problems.push(`${file}: ${rule} is fixed. Remove it from rules-baseline.json.`);
      } else if (count < allowed) {
        problems.push(`${file}: ${rule} dropped from ${allowed} to ${count}. Lower its rules-baseline.json entry to ${count}.`);
      }
    }
  }
  return problems;
}

async function measureApp({ app, patterns }, repoRoot) {
  const appDir = path.join(repoRoot, 'apps', app);
  const requireFromApp = createRequire(path.join(appDir, 'package.json'));
  const { ESLint } = await import(pathToFileURL(requireFromApp.resolve('eslint')).href);
  const eslint = new ESLint({ cwd: appDir, ruleFilter: ({ ruleId }) => ruleId.startsWith('sonarjs/') });
  return measurementsFromResults(await eslint.lintFiles(patterns), repoRoot);
}

export async function measure(repoRoot = REPO_ROOT) {
  process.env[MEASURE_ENV] = '1';
  const scores = {};
  const counts = {};
  for (const app of APPS) {
    const measured = await measureApp(app, repoRoot);
    Object.assign(scores, measured.scores);
    Object.assign(counts, measured.counts);
  }
  return { scores, counts };
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  console.log(`Wrote ${file}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { scores, counts } = await measure();
  if (args.write === 'true') {
    const init = args.init === 'true';
    writeJson(
      COMPLEXITY_BASELINE_PATH,
      init ? buildComplexityBaseline(scores) : tightenComplexityBaseline(readJson(COMPLEXITY_BASELINE_PATH), scores),
    );
    writeJson(RULES_BASELINE_PATH, init ? buildRulesBaseline(counts) : tightenRulesBaseline(readJson(RULES_BASELINE_PATH), counts));
    return;
  }
  const problems = [
    ...compareComplexityBaseline(readJson(COMPLEXITY_BASELINE_PATH), scores),
    ...compareRulesBaseline(readJson(RULES_BASELINE_PATH), counts),
  ];
  if (problems.length === 0) {
    console.log('sonarjs OK: no new findings, grandfathered findings did not grow.');
    return;
  }
  for (const problem of problems) console.log(`::error::${problem}`);
  console.log(`\n${problems.length} sonarjs problem(s). After a fix, \`node .github/scripts/sonarjs/check.mjs --write\` lowers or removes grandfathered entries; it never adds a finding or raises a limit.`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
