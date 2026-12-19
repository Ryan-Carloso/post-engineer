#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FEATURE_I18N_KEYS, extractBlock, renderReadmeBlock } from './copy.mjs';

export const FILES = {
  readmeEn: 'README.md',
  landing: 'apps/web/app/landing/sections.tsx',
  hero: 'apps/web/app/landing/persona-mockup.tsx',
  comparison: 'apps/web/app/landing/comparison.tsx',
  landingEn: 'apps/web/lib/i18n/locales/en/home.ts',
  landingPt: 'apps/web/lib/i18n/locales/pt/home.ts',
  accounts: 'apps/web/app/(main)/accounts/accounts-frame.tsx',
  metaNotice: 'apps/web/components/ui/meta-notice.tsx',
  accountsEn: 'apps/web/lib/i18n/locales/en/accounts.ts',
  accountsPt: 'apps/web/lib/i18n/locales/pt/accounts.ts',
  agents: 'AGENTS.md',
};

export function checkContents(files, { features, metaProviders }) {
  const violations = [];
  const fail = (file, message) => violations.push({ file, message });

  for (const [key, locale] of [['readmeEn', 'en']]) {
    const block = extractBlock(files[key] ?? '', locale);
    if (block === null) fail(FILES[key], 'missing public-copy block; run node .github/scripts/public-copy/generate.mjs');
    else if (block !== renderReadmeBlock(locale, features)) fail(FILES[key], 'generated block drifts from copy.mjs; run node .github/scripts/public-copy/generate.mjs');
  }

  if (features.length === 0) fail(FILES.landing, 'PUBLIC_FEATURES must not be empty');
  if (!/\bPUBLIC_PROVIDERS\s*\.\s*map\s*\(/.test(files.landing ?? '')) fail(FILES.landing, 'platform strip must render PUBLIC_PROVIDERS from shared/contracts/providers.ts');
  if (/\bSOCIAL_PROVIDERS\b/.test(files.landing ?? '')) fail(FILES.landing, 'platform strip must not render SOCIAL_PROVIDERS (it features Meta networks as self-serve)');
  if (!/\bPUBLIC_FEATURES\s*\.\s*map\s*\(/.test(files.landing ?? '')) fail(FILES.landing, 'differentiators must render PUBLIC_FEATURES from shared/contracts/public-features.ts');
  if (!/\bPUBLIC_PROVIDERS\b/.test(files.comparison ?? '')) fail(FILES.comparison, 'comparison table must count PUBLIC_PROVIDERS from shared/contracts/providers.ts');
  if (/\bSOCIAL_PROVIDERS\b/.test(files.comparison ?? '')) fail(FILES.comparison, 'comparison table must not count SOCIAL_PROVIDERS (it features Meta networks as self-serve)');

  for (const provider of metaProviders) {
    if (new RegExp(`['"]${provider}['"]`).test(files.hero ?? '')) fail(FILES.hero, `hero mock must not feature Meta provider '${provider}'`);
  }

  for (const [key, file] of [['landingEn', FILES.landingEn], ['landingPt', FILES.landingPt]]) {
    for (const id of features) {
      if (!(files[key] ?? '').includes(`${FEATURE_I18N_KEYS[id]}:`)) fail(file, `missing landing copy for public feature '${id}' (${FEATURE_I18N_KEYS[id]})`);
    }
    if (!(files[key] ?? '').includes('metaNote:')) fail(file, 'missing landing.metaNote (Meta restriction + WhatsApp)');
  }

  if (!(files.accounts ?? '').includes('metaRestricted')) fail(FILES.accounts, 'accounts page must show the Meta restricted-access notice (accounts.metaRestricted*)');
  if (!(files.accounts ?? '').includes('MetaNotice')) fail(FILES.accounts, 'accounts Meta notice must render MetaNotice');
  if (!(files.metaNotice ?? '').includes('whatsappUrl')) fail(FILES.metaNotice, 'MetaNotice must link WhatsApp via whatsappUrl() from lib/public-links');
  for (const [key, file] of [['accountsEn', FILES.accountsEn], ['accountsPt', FILES.accountsPt]]) {
    if (!(files[key] ?? '').includes('metaRestrictedTitle:')) fail(file, 'missing accounts.metaRestrictedTitle');
  }

  if (!(files.agents ?? '').includes('public-copy')) fail(FILES.agents, 'AGENTS.md must state the public-copy rule');
  return violations;
}

export async function run(root) {
  const providers = await import(pathToFileURL(join(root, 'shared/contracts/providers.ts')).href);
  const featuresModule = await import(pathToFileURL(join(root, 'shared/contracts/public-features.ts')).href);
  const derived = providers.SOCIAL_PROVIDERS.filter((p) => !providers.META_PROVIDERS.includes(p));
  if (JSON.stringify(derived) !== JSON.stringify([...providers.PUBLIC_PROVIDERS])) {
    return [{ file: 'shared/contracts/providers.ts', message: 'PUBLIC_PROVIDERS must be SOCIAL_PROVIDERS minus META_PROVIDERS' }];
  }
  const files = Object.fromEntries(Object.entries(FILES).map(([key, path]) => {
    try { return [key, readFileSync(join(root, path), 'utf8')]; } catch { return [key, '']; }
  }));
  return checkContents(files, { features: [...featuresModule.PUBLIC_FEATURES], metaProviders: [...providers.META_PROVIDERS] });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { execFileSync } = await import('node:child_process');
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const violations = await run(root);
  for (const { file, message } of violations) {
    if (process.env.GITHUB_ACTIONS === 'true') console.log(`::error file=${file}::${message}`);
    else console.log(`${file}: ${message}`);
  }
  if (violations.length > 0) {
    console.log(`\npublic-copy: ${violations.length} violation(s). One list: shared/contracts/{providers,public-features}.ts.`);
    process.exit(1);
  }
  console.log('public-copy: clean.');
}
