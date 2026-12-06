import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { languageOf } from './languages.mjs';
import { cssComments, dockerComments, inlineLineComments, jsoncComments, lineComments, markdownComments, markupComments } from './scan-plain.mjs';
import { shellComments } from './scan-shell.mjs';
import { sqlComments } from './scan-sql.mjs';
import { yamlComments } from './scan-yaml.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');

let tsModule = null;
export function loadTypeScript() {
  if (tsModule === null) {
    const require = createRequire(path.join(REPO_ROOT, 'apps/web/package.json'));
    tsModule = require('typescript');
  }
  return tsModule;
}

export function scriptKind(ts, file) {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.(c|m)?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function tsComments(text, file) {
  const ts = loadTypeScript();
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(ts, file));
  const jsxTextSpans = [];
  const emptyJsxExpressions = [];
  const seen = new Map();
  const add = (ranges) => {
    if (ranges === undefined) return;
    for (const r of ranges) if (!seen.has(r.pos)) seen.set(r.pos, { start: r.pos, end: r.end });
  };
  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.JsxText) {
      jsxTextSpans.push([node.pos, node.end]);
      return;
    }
    if (node.kind === ts.SyntaxKind.JsxExpression && node.expression === undefined) {
      emptyJsxExpressions.push([node.getStart(sf), node.end]);
    }
    const children = node.getChildren(sf);
    if (children.length === 0) {
      add(ts.getLeadingCommentRanges(text, node.pos));
      add(ts.getTrailingCommentRanges(text, node.end));
      return;
    }
    for (const child of children) visit(child);
  };
  visit(sf);
  const insideJsxText = (pos) => jsxTextSpans.some(([s, e]) => pos >= s && pos < e);
  return [...seen.values()]
    .filter((c) => !insideJsxText(c.start))
    .sort((a, b) => a.start - b.start)
    .map((c) => {
      const body = text.slice(c.start, c.end);
      const wrapper = emptyJsxExpressions.find(([s, e]) => s < c.start && c.end <= e);
      return { ...c, text: body, jsxWrapper: wrapper ?? null };
    });
}

function pyComments(text) {
  const out = execFileSync('python3', ['-I', path.join(HERE, 'py_comments.py')], {
    input: text,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out).map((c) => ({ ...c, jsxWrapper: null }));
}

export function pySameAst(before, after) {
  const out = execFileSync('python3', ['-I', path.join(HERE, 'py_same_ast.py')], {
    input: JSON.stringify({ before, after }),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out) === true;
}

export function lineOf(text, pos) {
  return text.slice(0, pos).split('\n').length;
}

const shell = (text) => shellComments(text, pyComments);

const SCANNERS = {
  script: tsComments,
  python: pyComments,
  shell,
  yaml: (text) => yamlComments(text, shell),
  sql: sqlComments,
  css: cssComments,
  jsonc: jsoncComments,
  docker: dockerComments,
  lines: lineComments,
  'inline-lines': inlineLineComments,
  markup: markupComments,
  markdown: markdownComments,
};

export function findComments(text, file) {
  const language = languageOf(file);
  return language === null ? [] : SCANNERS[language](text, file);
}
