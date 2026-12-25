import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function emptyRecord() {
  return {
    functions: new Map(),
    functionHits: new Map(),
    lines: new Map(),
    branches: new Map(),
  };
}

function parseLcov(text, records) {
  for (const rawRecord of text.split('end_of_record')) {
    let current = null;
    for (const rawLine of rawRecord.split('\n')) {
      const line = rawLine.trim();
      if (line.length === 0) continue;
      const separator = line.indexOf(':');
      if (separator === -1) continue;
      const tag = line.slice(0, separator);
      const value = line.slice(separator + 1);
      if (tag === 'SF') {
        current = records.get(value) ?? emptyRecord();
        records.set(value, current);
        continue;
      }
      if (current === null) continue;
      if (tag === 'FN') {
        const comma = value.indexOf(',');
        if (comma === -1) continue;
        const lineNumber = Number(value.slice(0, comma));
        const name = value.slice(comma + 1);
        if (Number.isInteger(lineNumber) && name.length > 0) current.functions.set(name, lineNumber);
      } else if (tag === 'FNDA') {
        const comma = value.indexOf(',');
        if (comma === -1) continue;
        const hits = Number(value.slice(0, comma));
        const name = value.slice(comma + 1);
        if (Number.isFinite(hits) && name.length > 0) {
          current.functionHits.set(name, (current.functionHits.get(name) ?? 0) + hits);
        }
      } else if (tag === 'DA') {
        const parts = value.split(',');
        const lineNumber = Number(parts[0]);
        const hits = Number(parts[1]);
        if (!Number.isInteger(lineNumber) || !Number.isFinite(hits)) continue;
        const previous = current.lines.get(lineNumber) ?? { hits: 0, checksum: '' };
        current.lines.set(lineNumber, {
          hits: previous.hits + hits,
          checksum: parts[2] !== undefined && parts[2].length > 0 ? parts[2] : previous.checksum,
        });
      } else if (tag === 'BRDA') {
        const parts = value.split(',');
        if (parts.length < 4) continue;
        const key = `${parts[0]},${parts[1]},${parts[2]}`;
        const taken = parts[3] === '-' ? '-' : Number(parts[3]);
        if (taken !== '-' && !Number.isFinite(taken)) continue;
        const previous = current.branches.get(key);
        if (previous === undefined) {
          current.branches.set(key, taken);
        } else if (previous === '-' && taken === '-') {
          current.branches.set(key, '-');
        } else {
          const previousHits = previous === '-' ? 0 : previous;
          const takenHits = taken === '-' ? 0 : taken;
          current.branches.set(key, previousHits + takenHits);
        }
      }
    }
  }
}

function renderRecord(sourceFile, record) {
  const functions = [...record.functions].sort((left, right) => left[1] - right[1] || left[0].localeCompare(right[0]));
  const lines = [...record.lines].sort((left, right) => left[0] - right[0]);
  const branches = [...record.branches].sort((left, right) => {
    const [ll, lb, lbr] = left[0].split(',').map(Number);
    const [rl, rb, rbr] = right[0].split(',').map(Number);
    return ll - rl || lb - rb || lbr - rbr;
  });
  const out = [`SF:${sourceFile}`];
  for (const [name, lineNumber] of functions) out.push(`FN:${lineNumber},${name}`);
  for (const [name, hits] of [...record.functionHits].sort((left, right) => left[0].localeCompare(right[0]))) {
    out.push(`FNDA:${hits},${name}`);
  }
  out.push(`FNF:${functions.length}`);
  out.push(`FNH:${[...record.functionHits.values()].filter((hits) => hits > 0).length}`);
  for (const [lineNumber, entry] of lines) {
    out.push(entry.checksum.length > 0 ? `DA:${lineNumber},${entry.hits},${entry.checksum}` : `DA:${lineNumber},${entry.hits}`);
  }
  out.push(`LF:${lines.length}`);
  out.push(`LH:${lines.filter(([, entry]) => entry.hits > 0).length}`);
  for (const [key, taken] of branches) out.push(`BRDA:${key},${taken}`);
  out.push(`BRF:${branches.length}`);
  out.push(`BRH:${branches.filter(([, taken]) => taken !== '-' && taken > 0).length}`);
  out.push('end_of_record');
  return out.join('\n');
}

export function mergeLcov(inputs) {
  const records = new Map();
  for (const input of inputs) {
    if (typeof input === 'string') parseLcov(input, records);
  }
  return [...records]
    .sort((left, right) => left[0].localeCompare(right[0]))
    .map(([sourceFile, record]) => renderRecord(sourceFile, record))
    .join('\n');
}

function collectLcovFiles(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name === 'lcov.info') files.push(full);
    }
  };
  walk(dir);
  return files.sort();
}

function arg(name) {
  const index = process.argv.indexOf(name);
  if (index === -1 || index + 1 >= process.argv.length) {
    throw new Error(`missing ${name}`);
  }
  return process.argv[index + 1];
}

function main() {
  const dir = path.resolve(arg('--dir'));
  const out = path.resolve(arg('--out'));
  const files = collectLcovFiles(dir);
  if (files.length === 0) {
    throw new Error(`no lcov.info files found under ${dir}`);
  }
  const merged = mergeLcov(files.map((file) => readFileSync(file, 'utf8')));
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, `${merged}\n`);
  process.stdout.write(`merged ${files.length} lcov file(s) into ${out}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
