#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PUBLIC_ROOT = 'apps/web/public';
export const DYNAMIC_ASSET_DIRS = ['apps/web/public/caracter-samples'];

const TEXT_FILE = /\.(ts|tsx|mts|mjs|cjs|js|jsx|md|mdx|json|txt|html|css|yml|yaml|toml|xml|svg)$/;

export function isDynamicAsset(asset) {
  const file = `${PUBLIC_ROOT}/${asset}`;
  return DYNAMIC_ASSET_DIRS.some((dir) => file.startsWith(`${dir}/`));
}

export function findUnreferencedAssets(assets, texts) {
  const entries = Object.entries(texts);
  return assets.filter((asset) => {
    if (isDynamicAsset(asset)) return false;
    return !entries.some(([file, text]) => file !== `${PUBLIC_ROOT}/${asset}` && text.includes(asset));
  });
}

export function describeFinding(asset) {
  return `${PUBLIC_ROOT}/${asset} is not referenced by any tracked file - delete it or add its directory to DYNAMIC_ASSET_DIRS`;
}

function trackedFiles(root) {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
}

export function run(root) {
  const tracked = trackedFiles(root);
  const assets = tracked.filter((file) => file.startsWith(`${PUBLIC_ROOT}/`)).map((file) => file.slice(PUBLIC_ROOT.length + 1));
  const texts = Object.fromEntries(
    tracked.filter((file) => TEXT_FILE.test(file)).map((file) => [file, readFileSync(path.join(root, file), 'utf8')]),
  );
  return findUnreferencedAssets(assets, texts);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const findings = run(root);
  for (const asset of findings) console.error(describeFinding(asset));
  if (findings.length > 0) {
    console.error(`\n${findings.length} unreferenced public asset(s).`);
    process.exit(1);
  }
  console.log('public assets: every file is referenced.');
}
