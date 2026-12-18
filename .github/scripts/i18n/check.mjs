#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LOCALES_DIR = 'apps/web/lib/i18n/locales';
export const REFERENCE_LOCALE = 'pt';
export const OTHER_LOCALE = 'en';
const SCAN_ROOTS = ['apps/web/app', 'apps/web/components', 'apps/web/lib', 'apps/web/hooks'];
const SKIP_DIRS = new Set(['node_modules', 'locales']);

function skipString(src, i) {
  const q = src[i];
  i++;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') { i += 2; continue; }
    if (q === '`' && c === '$' && src[i + 1] === '{') {
      i += 2;
      let depth = 1;
      while (i < src.length && depth > 0) {
        const ch = src[i];
        if (ch === "'" || ch === '"' || ch === '`') { i = skipString(src, i); continue; }
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        i++;
      }
      continue;
    }
    if (c === q) return i + 1;
    i++;
  }
  return i;
}
function skipWsComments(src, i) {
  for (;;) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (src[i] === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i);
      if (end === -1) throw new Error(`unterminated block comment at offset ${i}`);
      i = end + 2;
      continue;
    }
    return i;
  }
}
function scanValueEnd(src, i) {
  let depth = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') { i = skipString(src, i); continue; }
    if (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) { i = skipWsComments(src, i); continue; }
    if (c === '{' || c === '[' || c === '(') depth++;
    else if (c === '}' || c === ']' || c === ')') { if (depth === 0) break; depth--; }
    else if (c === ',' && depth === 0) break;
    i++;
  }
  return i;
}
function lineOf(src, idx) {
  let line = 1;
  for (let i = 0; i < idx; i++) if (src[i] === '\n') line++;
  return line;
}

export function parseEntries(src, openIdx) {
  const entries = [];
  let i = openIdx + 1;
  for (;;) {
    i = skipWsComments(src, i);
    if (src[i] === '}') return { entries, end: i };
    if (src[i] === ',') { i++; continue; }
    const start = i;
    if (src.startsWith('...', i)) {
      i += 3;
      while (i < src.length && /[\w$]/.test(src[i])) i++;
      entries.push({ key: null, raw: src.slice(start, i).trim(), start });
      continue;
    }
    let key = null;
    const km = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
    if (km) { key = km[0]; i += km[0].length; }
    else if (src[i] === "'" || src[i] === '"') { const e = skipString(src, i); key = src.slice(i + 1, e - 1); i = e; }
    else throw new Error(`unexpected character ${JSON.stringify(src[i])} at offset ${i}`);
    i = skipWsComments(src, i);
    if (src[i] !== ':') throw new Error(`expected ':' after key ${key} at offset ${i}`);
    i++;
    i = skipWsComments(src, i);
    const vStart = i;
    i = scanValueEnd(src, i);
    entries.push({ key, valueRaw: src.slice(vStart, i).trim(), start });
  }
}

function parseArrayItems(src, openIdx) {
  const items = [];
  let i = openIdx + 1;
  for (;;) {
    i = skipWsComments(src, i);
    if (i >= src.length) throw new Error('unterminated array');
    if (src[i] === ']') return items;
    if (src[i] === ',') { i++; continue; }
    const start = i;
    i = scanValueEnd(src, i);
    if (i === start) throw new Error(`unexpected character ${JSON.stringify(src[i])} at offset ${i}`);
    items.push(src.slice(start, i).trim());
  }
}

const normalizeExpr = (s) => s.replace(/\s+/g, ' ').trim();
function stringInfo(raw) {
  const templates = [];
  if (raw.startsWith('`')) {
    const re = /\$\{([^}]*(?:\{[^}]*\}[^}]*)*)\}/g;
    let m;
    while ((m = re.exec(raw))) templates.push(normalizeExpr(m[1]));
  }
  const withoutTemplates = raw.replace(/\$\{[^}]*\}/g, '');
  const placeholders = [...withoutTemplates.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  return { placeholders, templates: templates.sort() };
}

export function buildTree(raw, src, valueStart, resolveIdent, file, duplicates) {
  const trimmed = raw.trim();
  const first = trimmed[0];
  if (first === '{') {
    const { entries } = parseEntries(src, src.indexOf('{', valueStart));
    const node = { kind: 'object', entries: new Map(), order: [] };
    const seenPaths = new Map();
    for (const e of entries) {
      if (e.key === null) {
        const name = e.raw.slice(3).trim();
        const resolved = resolveIdent(name);
        if (!resolved) {
          node.entries.set(`<<unresolved:${name}>>`, { kind: 'other', raw: name });
          continue;
        }
        if (resolved.kind !== 'object') throw new Error(`spread of non-object ${name} in ${file}`);
        for (const [k, v] of resolved.entries) {
          if (node.entries.has(k)) {
            duplicates.push({ file, key: k, line: lineOf(src, e.start), note: `key '${k}' set again by spread ...${name} (earlier value shadowed)` });
          }
          seenPaths.set(k, true);
          node.entries.set(k, v);
          if (!node.order.includes(k)) node.order.push(k);
        }
        continue;
      }
      if (seenPaths.has(e.key)) {
        duplicates.push({ file, key: e.key, line: lineOf(src, e.start), note: `duplicate key '${e.key}' in the same object literal (earlier value shadowed)` });
      }
      seenPaths.set(e.key, true);
      const childStart = src.indexOf(e.valueRaw, e.start);
      const child = buildTree(e.valueRaw, src, childStart, resolveIdent, file, duplicates);
      node.entries.set(e.key, child);
      if (!node.order.includes(e.key)) node.order.push(e.key);
    }
    return node;
  }
  if (first === '[') {
    const items = parseArrayItems(src, src.indexOf('[', valueStart));
    return { kind: 'array', items: items.map((item) => buildTree(item, src, src.indexOf(item, valueStart), resolveIdent, file, duplicates)) };
  }
  if (first === "'" || first === '"' || first === '`') {
    return { kind: 'string', ...stringInfo(trimmed) };
  }
  return { kind: 'other', raw: normalizeExpr(trimmed) };
}

export function parseLocaleContent(content, file, resolveImport) {
  const duplicates = [];
  const locals = new Map();
  const imports = new Map();
  for (const m of content.matchAll(/import\s*\{([^}]+)\}\s*from\s*'(\.[^']+)'/g)) {
    const from = m[2];
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      const local = part.trim().split(/\s+as\s+/)[1]?.trim() ?? name;
      if (name) imports.set(local, { name, from });
    }
  }
  const resolveIdent = (name, seen = new Set()) => {
    if (locals.has(name)) return locals.get(name);
    if (imports.has(name)) {
      const { name: imported, from } = imports.get(name);
      const target = resolveImport(from, imported);
      if (target) return target;
    }
    if (seen.has(name)) return null;
    seen.add(name);
    return null;
  };
  const exportsMap = new Map();
  for (const m of content.matchAll(/^(export\s+)?const\s+(\w+)\s*=\s*/gm)) {
    const isExport = Boolean(m[1]);
    const name = m[2];
    const valueStart = m.index + m[0].length;
    if (content[valueStart] !== '{' && content[valueStart] !== '[') continue;
    let tree;
    try {
      const end = scanValueEnd(content, valueStart);
      const raw = content.slice(valueStart, end);
      tree = buildTree(raw, content, valueStart, (n) => resolveIdent(n), file, duplicates);
    } catch (err) {
      duplicates.push({ file, key: name, line: lineOf(content, m.index), note: `unparsable value: ${err.message}` });
      continue;
    }
    if (isExport) exportsMap.set(name, tree);
    else locals.set(name, tree);
  }
  return { exports: exportsMap, locals, duplicates };
}

function normalizeExportName(name) {
  return name.replace(/(En|Pt)$/, '').replace(/I18n$/, '');
}

export function compareTrees(path, ptNode, enNode, errors, file) {
  if (ptNode.kind !== enNode.kind) {
    errors.push({ file, message: `${path}: structure mismatch (pt is ${ptNode.kind}, en is ${enNode.kind})` });
    return;
  }
  if (ptNode.kind === 'object') {
    for (const key of ptNode.order) {
      if (!enNode.entries.has(key)) errors.push({ file, message: `${path}.${key}: missing in en` });
    }
    for (const key of enNode.order) {
      if (!ptNode.entries.has(key)) errors.push({ file, message: `${path}.${key}: extra in en (not in pt)` });
    }
    for (const key of ptNode.order) {
      if (enNode.entries.has(key)) compareTrees(`${path}.${key}`, ptNode.entries.get(key), enNode.entries.get(key), errors, file);
    }
    return;
  }
  if (ptNode.kind === 'array') {
    if (ptNode.items.length !== enNode.items.length) {
      errors.push({ file, message: `${path}: array length mismatch (pt ${ptNode.items.length}, en ${enNode.items.length})` });
      return;
    }
    ptNode.items.forEach((item, i) => compareTrees(`${path}[${i}]`, item, enNode.items[i], errors, file));
    return;
  }
  if (ptNode.kind === 'string') {
    if (JSON.stringify(ptNode.placeholders) !== JSON.stringify(enNode.placeholders)) {
      errors.push({ file, message: `${path}: placeholder mismatch (pt {${ptNode.placeholders.join(', ')}}, en {${enNode.placeholders.join(', ')}})` });
    }
    if (JSON.stringify(ptNode.templates) !== JSON.stringify(enNode.templates)) {
      errors.push({ file, message: `${path}: template expression mismatch (pt \${${ptNode.templates.join('}, ${')}}, en \${${enNode.templates.join('}, ${')}})` });
    }
    return;
  }
  if (ptNode.raw !== enNode.raw) {
    errors.push({ file, message: `${path}: expression mismatch (pt ${ptNode.raw}, en ${enNode.raw})` });
  }
}

function leafPaths(node, prefix, out) {
  if (node.kind === 'object') {
    for (const [k, v] of node.entries) leafPaths(v, prefix ? `${prefix}.${k}` : k, out);
  } else out.push(prefix);
  return out;
}

export function composedSections(localeFiles) {
  const sections = new Map();
  for (const [base, parsed] of localeFiles) {
    if (base === 'error') continue;
    if (base === 'mcp-tools') continue;
    for (const [exportName, tree] of parsed.exports) {
      if (tree.kind !== 'object') continue;
      const values = [...tree.entries.values()];
      const isSectionMap = values.length > 0 && values.every((v) => v.kind === 'object');
      if (isSectionMap) {
        for (const [section, sectionTree] of tree.entries) {
          if (!sections.has(section)) sections.set(section, new Map());
          for (const [k, v] of sectionTree.entries ?? []) sections.get(section).set(k, v);
        }
      } else {
        const section = normalizeExportName(exportName);
        if (!sections.has(section)) sections.set(section, new Map());
        for (const [k, v] of tree.entries) sections.get(section).set(k, v);
      }
    }
  }
  return sections;
}

function walkFiles(dir, results = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name)) walkFiles(full, results);
    } else if (/\.(ts|tsx)$/.test(name)) results.push(full);
  }
  return results;
}

export function collectReferences(root, knownSections = new Set()) {
  const refs = new Set();
  const looseRefs = new Set();
  const tRefs = new Set();
  const sectionKeys = new Set();
  const dynamic = [];
  const accessRefs = new Set();
  const files = [];
  for (const scanRoot of SCAN_ROOTS) {
    const dir = join(root, scanRoot);
    if (existsSync(dir)) files.push(...walkFiles(dir));
  }
  const isTestFile = (rel) => rel.includes('/__tests__/') || /\.(test|cy)\.(ts|tsx)$/.test(rel);
  for (const file of files) {
    const rel = relative(root, file);
    if (rel.startsWith(`${LOCALES_DIR}/`)) continue;
    const content = readFileSync(file, 'utf8');
    if (!isTestFile(rel)) {
      for (const m of content.matchAll(/\bt\(\s*(['"])([A-Za-z][\w]*(?:\.[\w]+)+)\1/g)) tRefs.add(m[2]);
      for (const m of content.matchAll(/\bt\(\s*`([^`]*)`/g)) dynamic.push({ file: rel, pattern: m[1] });
      for (const m of content.matchAll(/['"]([a-z][A-Za-z0-9]*\.[a-zA-Z][A-Za-z0-9]*(?:\.[a-zA-Z][A-Za-z0-9]*)?)['"]/g)) looseRefs.add(m[1]);
      if (content.includes('TranslationKey')) {
        for (const m of content.matchAll(/['"]([a-z][A-Za-z0-9]*\.[a-zA-Z][A-Za-z0-9]*(?:\.[a-zA-Z][A-Za-z0-9]*)?)['"]/g)) refs.add(m[1]);
      }
      for (const m of content.matchAll(/['"]([a-z][A-Za-z0-9]*)['"]/g)) sectionKeys.add(m[1]);
    }
    for (const m of content.matchAll(/\.([a-z][A-Za-z0-9]*)\.([a-z][A-Za-z0-9]*)\b/g)) {
      if (knownSections.has(m[1])) accessRefs.add(`${m[1]}.${m[2]}`);
    }
    if (!isTestFile(rel) && knownSections.size > 0) {
      const bindings = new Map();
      for (const section of knownSections) {
        const esc = section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const assignRe = new RegExp(`\\b(\\w+)\\s*=\\s*[\\w.\\[\\]'"]*?\\.${esc}\\b`, 'g');
        for (const m of content.matchAll(assignRe)) bindings.set(m[1], section);
        const typedRe = new RegExp(`\\b(\\w+)\\s*:\\s*Dictionary\\[['"]${esc}['"]\\]`, 'g');
        for (const m of content.matchAll(typedRe)) bindings.set(m[1], section);
      }
      for (const [varName, section] of bindings) {
        const escVar = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        for (const m of content.matchAll(new RegExp(`\\b${escVar}\\.([a-z][A-Za-z0-9]*)\\b`, 'g'))) {
          accessRefs.add(`${section}.${m[1]}`);
        }
        for (const m of content.matchAll(new RegExp(`\\{([^}]*)\\}\\s*=\\s*${escVar}\\b`, 'g'))) {
          for (const part of m[1].split(',')) {
            const leaf = part.trim().split(/[:=]/)[0].trim();
            if (/^[a-z][A-Za-z0-9]*$/.test(leaf)) accessRefs.add(`${section}.${leaf}`);
          }
        }
      }
    }
  }
  return { refs, looseRefs, tRefs, sectionKeys, dynamic, accessRefs };
}

function globToRegExp(glob) {
  return new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
}

export function run(root, options = {}) {
  const errors = [];
  const warnings = [];
  const fail = (file, message) => errors.push({ file, message });
  const warn = (file, message) => warnings.push({ file, message });

  let allowlist = [];
  const allowPath = join(root, '.github/scripts/i18n/allowlist.json');
  if (existsSync(allowPath)) {
    try { allowlist = JSON.parse(readFileSync(allowPath, 'utf8')).unused ?? []; } catch (err) {
      fail('.github/scripts/i18n/allowlist.json', `invalid JSON: ${err.message}`);
    }
  }
  const allowPatterns = allowlist.map((e) => ({ re: globToRegExp(e.pattern), reason: e.reason ?? '' }));

  const baseDir = join(root, LOCALES_DIR);
  const perLocale = new Map();
  for (const lang of [REFERENCE_LOCALE, OTHER_LOCALE]) {
    const dir = join(baseDir, lang);
    const parsed = new Map();
    if (!existsSync(dir)) { fail(LOCALES_DIR, `missing locale directory ${LOCALES_DIR}/${lang}`); continue; }
    const cache = new Map();
    const loadFile = (relDir, langName) => {
      const key = `${langName}/${relDir}`;
      if (cache.has(key)) return cache.get(key);
      const filePath = join(baseDir, langName, `${relDir}.ts`);
      if (!existsSync(filePath)) { cache.set(key, null); return null; }
      const content = readFileSync(filePath, 'utf8');
      const result = parseLocaleContent(content, `${LOCALES_DIR}/${langName}/${relDir}.ts`, (from, imported) => {
        if (!from.startsWith('.')) return null;
        const target = loadFile(from.replace(/^\.\//, ''), langName);
        return target?.exports.get(imported) ?? target?.locals.get(imported) ?? null;
      });
      cache.set(key, result);
      return result;
    };
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.ts')).sort()) {
      const base = name.replace(/\.ts$/, '');
      parsed.set(base, loadFile(base, lang));
    }
    perLocale.set(lang, parsed);
  }

  const ptFiles = perLocale.get(REFERENCE_LOCALE) ?? new Map();
  const enFiles = perLocale.get(OTHER_LOCALE) ?? new Map();
  for (const base of ptFiles.keys()) {
    if (!enFiles.has(base)) fail(`${LOCALES_DIR}/${OTHER_LOCALE}/${base}.ts`, `missing ${OTHER_LOCALE} counterpart for ${REFERENCE_LOCALE} file ${base}.ts`);
  }
  for (const base of enFiles.keys()) {
    if (!ptFiles.has(base)) fail(`${LOCALES_DIR}/${OTHER_LOCALE}/${base}.ts`, `extra ${OTHER_LOCALE} file ${base}.ts has no ${REFERENCE_LOCALE} counterpart`);
  }

  for (const lang of [REFERENCE_LOCALE, OTHER_LOCALE]) {
    for (const [base, parsed] of perLocale.get(lang) ?? []) {
      for (const dup of parsed.duplicates) {
        fail(`${LOCALES_DIR}/${lang}/${base}.ts`, `${dup.note} (line ${dup.line})`);
      }
    }
  }
  for (const [base, ptParsed] of ptFiles) {
    const enParsed = enFiles.get(base);
    if (!enParsed) continue;
    const enByNormalized = new Map([...enParsed.exports].map(([n, t]) => [normalizeExportName(n), t]));
    for (const [exportName, ptTree] of ptParsed.exports) {
      const enTree = enByNormalized.get(normalizeExportName(exportName));
      const path = `${base}.ts:${exportName}`;
      if (!enTree) {
        fail(`${LOCALES_DIR}/${OTHER_LOCALE}/${base}.ts`, `${path}: missing export counterpart for ${REFERENCE_LOCALE} export ${exportName}`);
        continue;
      }
      compareTrees(path, ptTree, enTree, errors, `${LOCALES_DIR}/${OTHER_LOCALE}/${base}.ts`);
    }
    for (const name of enParsed.exports.keys()) {
      if (![...ptParsed.exports.keys()].some((n) => normalizeExportName(n) === normalizeExportName(name))) {
        fail(`${LOCALES_DIR}/${OTHER_LOCALE}/${base}.ts`, `${base}.ts:${name}: extra export not in ${REFERENCE_LOCALE}`);
      }
    }
  }

  const importers = ['apps/web/lib/i18n/index.ts', 'apps/web/lib/i18n/error.ts'];
  const importedLocaleFiles = new Set();
  const noteImports = (content) => {
    for (const m of content.matchAll(/from\s*'(\.\/locales\/(en|pt)\/([\w-]+))'/g)) importedLocaleFiles.add(`${m[2]}/${m[3]}`);
    for (const m of content.matchAll(/from\s*'\.\/([\w-]+)'/g)) importedLocaleFiles.add(`__self__/${m[1]}`);
  };
  for (const rel of importers) {
    const p = join(root, rel);
    if (existsSync(p)) noteImports(readFileSync(p, 'utf8'));
  }
  for (const [lang, files] of perLocale) {
    for (const base of files.keys()) {
      noteImports(readFileSync(join(baseDir, lang, `${base}.ts`), 'utf8'));
    }
  }
  for (const [lang, files] of perLocale) {
    for (const base of files.keys()) {
      if (importedLocaleFiles.has(`__self__/${base}`)) importedLocaleFiles.add(`${lang}/${base}`);
    }
  }
  for (const lang of [REFERENCE_LOCALE, OTHER_LOCALE]) {
    for (const base of perLocale.get(lang)?.keys() ?? []) {
      if (!importedLocaleFiles.has(`${lang}/${base}`)) {
        fail(`${LOCALES_DIR}/${lang}/${base}.ts`, `locale file is not imported by the composition (index.ts, error.ts or another locale file); its keys never reach the dictionaries`);
      }
    }
  }

  const ptSections = composedSections(ptFiles);
  const enSections = composedSections(enFiles);
  const composedKeys = new Set();
  for (const [section, keys] of ptSections) {
    for (const [leaf, tree] of keys) {
      for (const p of leafPaths(tree, '', [])) composedKeys.add(`${section}.${leaf}${p ? `.${p}` : ''}`);
    }
  }
  const { refs, looseRefs, tRefs, sectionKeys, dynamic, accessRefs } = collectReferences(root, new Set(ptSections.keys()));
  const knownSections = new Set(ptSections.keys());
  for (const ref of tRefs) {
    if (!composedKeys.has(ref)) {
      fail('apps/web', `t('${ref}') does not exist in the dictionaries`);
    }
  }
  for (const ref of refs) {
    if (!knownSections.has(ref.split('.')[0])) continue;
    if (!composedKeys.has(ref)) {
      fail('apps/web', `translation reference '${ref}' does not exist in the dictionaries`);
    }
  }
  for (const ref of tRefs) refs.add(ref);
  for (const d of dynamic) {
    warn(d.file, `dynamic translation key t(\`${d.pattern}\`) cannot be checked statically; keys it resolves to must be covered by allowlist.json if unused-detection matters`);
  }

  const dynamicSections = new Set();
  for (const d of dynamic) {
    const m = /^([a-z][A-Za-z0-9]*)\.\$\{/.exec(d.pattern);
    if (m) dynamicSections.add(m[1]);
  }

  const unused = [];
  for (const key of composedKeys) {
    const section = key.split('.')[0];
    const leafName = key.split('.').pop();
    if (refs.has(key) || looseRefs.has(key) || accessRefs.has(key)) continue;
    if (dynamicSections.has(section) && sectionKeys.has(leafName)) continue;
    const allowed = allowPatterns.find((a) => a.re.test(key));
    if (allowed) continue;
    unused.push({ key, section });
  }
  unused.sort((a, b) => a.key.localeCompare(b.key));
  const unusedFile = `${LOCALES_DIR}/${REFERENCE_LOCALE}`;
  if (options.strictUnused) {
    for (const u of unused) fail(unusedFile, `unused translation key '${u.key}' is not referenced by any detectable literal or property access (add an allowlist entry if it is reached dynamically)`);
  } else {
    for (const u of unused) warn(unusedFile, `possibly unused translation key '${u.key}' (no literal t('...') or .section.key access found; dynamic or destructured access is not visible to this check)`);
  }

  return { errors, warnings, unused: unused.map((u) => u.key), dynamic, keyCount: composedKeys.size };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { execFileSync } = await import('node:child_process');
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const strictUnused = process.argv.includes('--strict-unused');
  const { errors, warnings, keyCount, unused, dynamic } = run(root, { strictUnused });
  for (const e of errors) {
    if (process.env.GITHUB_ACTIONS === 'true') console.log(`::error file=${e.file}::${e.message}`);
    else console.log(`${e.file}: ${e.message}`);
  }
  for (const w of warnings) {
    if (process.env.GITHUB_ACTIONS === 'true') console.log(`::warning file=${w.file}::${w.message}`);
    else console.log(`warning: ${w.file}: ${w.message}`);
  }
  console.log(`i18n: checked ${keyCount} keys per language; ${errors.length} error(s), ${warnings.length} warning(s) (${unused.length} possibly unused, ${dynamic.length} dynamic references).`);
  process.exit(errors.length > 0 ? 1 : 0);
}
