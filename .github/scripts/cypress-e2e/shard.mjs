import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function listCypressSpecs(root) {
  const specDir = path.join(root, 'cypress', 'e2e');
  const specs = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.cy.ts')) {
        specs.push({
          path: path.relative(root, full).split(path.sep).join('/'),
          bytes: statSync(full).size,
        });
      }
    }
  };
  walk(specDir);
  specs.sort((left, right) => left.path.localeCompare(right.path));
  return specs;
}

export function assignSpecShards(specs, total) {
  if (!Number.isInteger(total) || total < 1) {
    throw new Error(`total shards must be a positive integer (got ${String(total)})`);
  }
  const bins = Array.from({ length: total }, () => ({ bytes: 0, specs: [] }));
  const ordered = [...specs].sort((left, right) => right.bytes - left.bytes || left.path.localeCompare(right.path));
  for (const spec of ordered) {
    let target = bins[0];
    for (const bin of bins) {
      if (bin.bytes < target.bytes) target = bin;
    }
    target.specs.push(spec.path);
    target.bytes += Math.max(0, spec.bytes);
  }
  return bins.map((bin) => bin.specs.sort((left, right) => left.localeCompare(right)));
}

function arg(name) {
  const index = process.argv.indexOf(name);
  if (index === -1 || index + 1 >= process.argv.length) {
    throw new Error(`missing ${name}`);
  }
  return process.argv[index + 1];
}

function main() {
  const root = path.resolve(arg('--root'));
  const shard = Number(arg('--shard'));
  const total = Number(arg('--total'));
  if (!Number.isInteger(shard) || shard < 1 || shard > total) {
    throw new Error(`shard ${String(shard)} is outside 1..${String(total)}`);
  }
  const shards = assignSpecShards(listCypressSpecs(root), total);
  process.stdout.write(`${shards[shard - 1].join(',')}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
