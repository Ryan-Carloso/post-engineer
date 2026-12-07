#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertPublicFeatures, extractBlock, renderReadmeBlock, replaceBlock } from './copy.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const { PUBLIC_FEATURES } = await import(pathToFileURL(join(root, 'shared/contracts/public-features.ts')).href);
assertPublicFeatures([...PUBLIC_FEATURES]);

for (const [file, locale] of [['README.md', 'en'], ['README.pt-BR.md', 'pt']]) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const block = renderReadmeBlock(locale, [...PUBLIC_FEATURES]);
  const current = extractBlock(text, locale);
  if (current === null) {
    console.error(`${file}: public-copy anchors not found (features heading or scheduling bullet).`);
    process.exit(1);
  }
  if (current === block) {
    console.log(`${file}: unchanged`);
    continue;
  }
  writeFileSync(path, replaceBlock(text, locale, block));
  console.log(`${file}: regenerated`);
}
