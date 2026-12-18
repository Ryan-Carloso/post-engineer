import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, afterEach } from 'node:test';
import { buildTree, parseLocaleContent, run } from './check.mjs';

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture({ en, pt, indexImports, appCode }) {
  const root = mkdtempSync(join(tmpdir(), 'i18n-check-'));
  roots.push(root);
  const write = (rel, content) => {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), content);
  };
  mkdirSync(join(root, 'apps/web/lib/i18n/locales/en'), { recursive: true });
  mkdirSync(join(root, 'apps/web/lib/i18n/locales/pt'), { recursive: true });
  mkdirSync(join(root, 'apps/web/app'), { recursive: true });
  for (const [base, content] of Object.entries(en)) write(`apps/web/lib/i18n/locales/en/${base}.ts`, content);
  for (const [base, content] of Object.entries(pt)) write(`apps/web/lib/i18n/locales/pt/${base}.ts`, content);
  write('apps/web/lib/i18n/index.ts', indexImports);
  write('apps/web/app/page.tsx', appCode);
  return root;
}

const enHome = `export const homeEn = {\n  title: 'Hello {name}',\n  sub: { hint: 'Hint' },\n};\n`;
const ptHome = `export const homePt = {\n  title: 'Olá {name}',\n  sub: { hint: 'Dica' },\n};\n`;
const indexFor = (lang, base, name) => `import { ${name} } from './locales/${lang}/${base}';\n`;

describe('i18n check gate', () => {
  it('passes a consistent tree', () => {
    const root = fixture({
      en: { home: enHome },
      pt: { home: ptHome },
      indexImports: indexFor('en', 'home', 'homeEn') + indexFor('pt', 'home', 'homePt'),
      appCode: `const label = t('home.title', { name: 'x' });\nconst hint = t('home.sub.hint');\n`,
    });
    const result = run(root);
    assert.deepEqual(result.errors, []);
    assert.equal(result.keyCount, 2);
  });

  it('fails when a key is missing in en', () => {
    const root = fixture({
      en: { home: `export const homeEn = {\n  title: 'Hello',\n};\n` },
      pt: { home: ptHome },
      indexImports: indexFor('en', 'home', 'homeEn') + indexFor('pt', 'home', 'homePt'),
      appCode: `const label = t('home.title');\n`,
    });
    const result = run(root);
    assert.ok(result.errors.some((e) => e.message.includes('missing in en')), JSON.stringify(result.errors));
  });

  it('fails on an extra key in en and on placeholder drift', () => {
    const root = fixture({
      en: { home: `export const homeEn = {\n  title: 'Hello',\n  extra: 'Extra',\n  sub: { hint: 'Hint' },\n};\n` },
      pt: { home: ptHome },
      indexImports: indexFor('en', 'home', 'homeEn') + indexFor('pt', 'home', 'homePt'),
      appCode: `const label = t('home.title');\n`,
    });
    const result = run(root);
    assert.ok(result.errors.some((e) => e.message.includes('extra in en')), JSON.stringify(result.errors));
    assert.ok(result.errors.some((e) => e.message.includes('placeholder mismatch')), JSON.stringify(result.errors));
  });

  it('fails on duplicate keys inside one object literal', () => {
    const root = fixture({
      en: { home: `export const homeEn = {\n  title: 'One',\n  title: 'Two',\n  sub: { hint: 'Hint' },\n};\n` },
      pt: { home: ptHome },
      indexImports: indexFor('en', 'home', 'homeEn') + indexFor('pt', 'home', 'homePt'),
      appCode: `const label = t('home.title');\n`,
    });
    const result = run(root);
    assert.ok(result.errors.some((e) => e.message.includes("duplicate key 'title'")), JSON.stringify(result.errors));
  });

  it('fails when a t() reference does not exist', () => {
    const root = fixture({
      en: { home: enHome },
      pt: { home: ptHome },
      indexImports: indexFor('en', 'home', 'homeEn') + indexFor('pt', 'home', 'homePt'),
      appCode: `const label = t('home.nope');\n`,
    });
    const result = run(root);
    assert.ok(result.errors.some((e) => e.message.includes("t('home.nope') does not exist")), JSON.stringify(result.errors));
  });

  it('fails when a locale file is not composed by index.ts', () => {
    const root = fixture({
      en: { home: enHome },
      pt: { home: ptHome },
      indexImports: indexFor('pt', 'home', 'homePt'),
      appCode: `const label = t('home.title');\n`,
    });
    const result = run(root);
    assert.ok(result.errors.some((e) => e.message.includes('not imported by the composition')), JSON.stringify(result.errors));
  });

  it('reports dynamic keys instead of failing, and treats their leaf literals as used', () => {
    const root = fixture({
      en: { home: enHome },
      pt: { home: ptHome },
      indexImports: indexFor('en', 'home', 'homeEn') + indexFor('pt', 'home', 'homePt'),
      appCode: `const entries = [{ key: 'title' }];\nconst label = t(\`home.\${entries[0].key}\`);\n`,
    });
    const result = run(root);
    assert.deepEqual(result.errors, []);
    assert.equal(result.dynamic.length, 1);
    assert.ok(result.unused.includes('home.sub.hint'));
    assert.ok(!result.unused.includes('home.title'));
  });

  it('fails on a nested structure mismatch', () => {
    const root = fixture({
      en: { home: `export const homeEn = {\n  title: 'Hello',\n  sub: 'flat',\n};\n` },
      pt: { home: ptHome },
      indexImports: indexFor('en', 'home', 'homeEn') + indexFor('pt', 'home', 'homePt'),
      appCode: `const label = t('home.title');\n`,
    });
    const result = run(root);
    assert.ok(result.errors.some((e) => e.message.includes('structure mismatch')), JSON.stringify(result.errors));
  });
});

describe('parseLocaleContent', () => {
  it('resolves spreads of imported consts', () => {
    const tools = parseLocaleContent(`export const toolsEn = {\n  toolA: 'A',\n};\n`, 'tools.ts', () => null);
    const parsed = parseLocaleContent(
      `import { toolsEn } from './mcp-tools';\nexport const apiKeysEn2 = {\n  own: 'Own',\n  ...toolsEn,\n};\n`,
      'api-keys.ts',
      () => tools.exports.get('toolsEn'),
    );
    const tree = parsed.exports.get('apiKeysEn2');
    assert.deepEqual(tree.order, ['own', 'toolA']);
    assert.equal(tree.entries.get('toolA').kind, 'string');
  });

  it('fails on an explicit key that shadows a spread key', () => {
    const tools = parseLocaleContent(`export const toolsEn = {\n  toolA: 'A',\n};\n`, 'tools.ts', () => null);
    const parsed = parseLocaleContent(
      `import { toolsEn } from './tools';\nexport const xEn = {\n  ...toolsEn,\n  toolA: 'Override',\n};\n`,
      'x.ts',
      () => tools.exports.get('toolsEn'),
    );
    assert.ok(parsed.duplicates.some((d) => d.note.includes("duplicate key 'toolA'")), JSON.stringify(parsed.duplicates));
  });

  it('counts a fragment as composed regardless of file visit order', () => {
    const enTools = `export const toolsEn = {\n  toolA: 'A',\n};\n`;
    const ptTools = `export const toolsPt = {\n  toolA: 'A',\n};\n`;
    const enHome2 = `import { toolsEn } from './aaa-tools';\nexport const homeEn = {\n  ...toolsEn,\n};\n`;
    const ptHome2 = `import { toolsPt } from './aaa-tools';\nexport const homePt = {\n  ...toolsPt,\n};\n`;
    const root = fixture({
      en: { 'aaa-tools': enTools, 'zzz-home': enHome2 },
      pt: { 'aaa-tools': ptTools, 'zzz-home': ptHome2 },
      indexImports: indexFor('en', 'zzz-home', 'homeEn') + indexFor('pt', 'zzz-home', 'homePt'),
      appCode: `const label = t('home.toolA');\n`,
    });
    const result = run(root);
    assert.ok(!result.errors.some((e) => e.message.includes('not imported by the composition')), JSON.stringify(result.errors));
  });

  it('fails fast on an unterminated block comment instead of looping', () => {
    const parsed = parseLocaleContent("export const xEn = {\n  /* unterminated\n  a: 'A',\n};\n", 'x.ts', () => null);
    assert.ok(parsed.duplicates.some((d) => d.note.includes('unterminated block comment')), JSON.stringify(parsed.duplicates));
    assert.equal(parsed.exports.has('xEn'), false);
  });

  it('fails fast on an unterminated array instead of looping', () => {
    const src = "const x = ['a', 'b'";
    assert.throws(
      () => buildTree("['a', 'b'", src, src.indexOf('['), () => null, 'x.ts', []),
      /unterminated array/,
    );
  });

  it('extracts placeholders and template expressions', () => {
    const parsed = parseLocaleContent(
      "export const xEn = {\n  a: 'Hi {name} of {count}',\n  b: `Seats ${BETA_SEATS} taken`,\n};\n",
      'x.ts',
      () => null,
    );
    const tree = parsed.exports.get('xEn');
    assert.deepEqual(tree.entries.get('a').placeholders, ['count', 'name']);
    assert.deepEqual(tree.entries.get('b').templates, ['BETA_SEATS']);
    assert.deepEqual(tree.entries.get('b').placeholders, []);
  });
});
