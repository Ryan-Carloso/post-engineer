import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { sameCode } from './code-tokens.mjs';
import { languageOf } from './languages.mjs';
import { findComments, pySameAst } from './scan.mjs';
import { loadYaml } from './scan-yaml.mjs';
import { stripComments } from './strip.mjs';

function parsesAsShell(text) {
  try {
    execFileSync('bash', ['-n'], { input: text, stdio: ['pipe', 'ignore', 'ignore'] });
    return true;
  } catch {
    return false;
  }
}

const withoutBlankLines = (text) => text.split('\n').map((line) => line.trimEnd()).filter((line) => line !== '').join('\n');

function comparable(value, key) {
  if (Array.isArray(value)) return value.map((item) => comparable(item, null));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, comparable(item, name)]));
  }
  if (key !== 'run' || typeof value !== 'string') return value;
  return withoutBlankLines(stripComments(value, findComments(value, 'run.sh')));
}

function sameYaml(before, after) {
  const { parseAllDocuments } = loadYaml();
  const read = (text) => parseAllDocuments(text).map((document) => comparable(document.toJS(), null));
  return isDeepStrictEqual(read(before), read(after));
}

const CHECKS = {
  script: sameCode,
  python: pySameAst,
  yaml: sameYaml,
  shell: (_before, after) => parsesAsShell(after),
};

export function unchangedByStripping(before, after, file) {
  if (findComments(after, file).length > 0) return false;
  const check = CHECKS[languageOf(file)];
  return check === undefined || check(before, after, file);
}
