import { createRequire } from 'node:module';
import { shifted, comment } from './spans.mjs';

const require = createRequire(import.meta.url);
let library = null;
export function loadYaml() {
  if (library === null) library = require('yaml');
  return library;
}

const SHELL_KEYS = new Set(['run']);
const PINNED_USES = /uses:[ \t]+\S+@[0-9a-f]{40}[ \t]+$/;
const VERSION_PIN = /^# v\d+(\.\d+)*$/;

const isVersionPin = (text, c) => VERSION_PIN.test(c.text.trimEnd()) && PINNED_USES.test(text.slice(text.lastIndexOf('\n', c.start) + 1, c.start));

function dedent(raw) {
  const lines = raw.split('\n');
  const indent = Math.min(...lines.filter((line) => line.trim() !== '').map((line) => line.length - line.trimStart().length));
  const offsets = [];
  let source = 0;
  const kept = lines.map((line) => {
    const cut = Math.min(Number.isFinite(indent) ? indent : 0, line.length);
    const piece = line.slice(cut);
    for (let k = 0; k <= piece.length; k++) offsets.push(source + cut + k);
    source += line.length + 1;
    return piece;
  });
  return { text: kept.join('\n'), offsetAt: (position) => offsets[position] };
}

export function yamlComments(text, shell) {
  const { Parser, parseAllDocuments, visit, isScalar } = loadYaml();
  const found = [];
  const walk = (node) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node === null || typeof node !== 'object') return;
    if (node.type === 'comment') found.push(comment(text, node.offset, node.offset + node.source.length));
    for (const value of Object.values(node)) if (typeof value === 'object') walk(value);
  };
  walk([...new Parser().parse(text)]);
  for (const document of parseAllDocuments(text, { keepSourceTokens: true })) {
    if (document.errors.length > 0) throw new Error(document.errors[0].message);
    visit(document, {
      Pair(_key, pair) {
        if (!isScalar(pair.key) || !SHELL_KEYS.has(pair.key.value)) return;
        const token = pair.value?.srcToken;
        if (token?.type !== 'block-scalar') return;
        const start = token.offset + token.props.reduce((sum, prop) => sum + prop.source.length, 0);
        const body = dedent(token.source);
        found.push(...shifted(shell(body.text), (position) => start + body.offsetAt(position), text));
      },
    });
  }
  return found.filter((c) => !isVersionPin(text, c)).sort((a, b) => a.start - b.start);
}
