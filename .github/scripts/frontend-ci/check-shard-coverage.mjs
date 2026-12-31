import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { WEB_SHARD_TOTAL, planDigest } from './shard-tests.mjs';

function isStringList(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.length > 0);
}

function markerProblem(marker, total, seen) {
  if (!Number.isInteger(marker.shard) || marker.shard < 1 || marker.shard > total) {
    return `shard marker ${marker.shard} is outside 1..${total}`;
  }
  if (!Number.isInteger(marker.selected) || marker.selected < 0) {
    return `shard ${marker.shard} has a bad selected count`;
  }
  if (seen.has(marker.shard)) return `duplicate marker for shard ${marker.shard}`;
  seen.add(marker.shard);
  if (!isStringList(marker.files)) return `shard ${marker.shard} marker has no files list`;
  if (marker.selected !== marker.files.length) {
    return `shard ${marker.shard} selected ${marker.selected} but its files list has ${marker.files.length} entries`;
  }
  if (!Array.isArray(marker.plan) || marker.plan.length !== total || !marker.plan.every(isStringList)) {
    return `shard ${marker.shard} marker has no valid plan`;
  }
  if (typeof marker.planDigest !== 'string' || marker.planDigest.length === 0) {
    return `shard ${marker.shard} marker has no plan digest`;
  }
  if (planDigest(marker.plan) !== marker.planDigest) {
    return `shard ${marker.shard} plan digest does not match its plan`;
  }
  const planned = marker.plan.flat();
  if (new Set(planned).size !== planned.length) {
    return `shard ${marker.shard} plan lists a file more than once`;
  }
  return null;
}

export function assessShardCoverage({ markers, coverageShards, total }) {
  if (!Array.isArray(markers) || markers.length !== total) {
    return { ok: false, reason: `expected ${total} shard markers, found ${markers.length}` };
  }
  if (markers.length === 0) return { ok: true, reason: 'no shard selected tests' };
  const seen = new Set();
  for (const marker of markers) {
    const problem = markerProblem(marker, total, seen);
    if (problem !== null) return { ok: false, reason: problem };
  }
  const byShard = [...markers].sort((a, b) => a.shard - b.shard);
  const [first, ...rest] = byShard;
  for (const marker of rest) {
    if (marker.planDigest !== first.planDigest) {
      return {
        ok: false,
        reason: `shard ${marker.shard} plan digest differs from shard ${first.shard}: shards computed different plans`,
      };
    }
  }
  const ranFiles = new Set();
  for (const marker of byShard) {
    const slice = new Set(first.plan[marker.shard - 1]);
    const files = new Set(marker.files);
    const missing = [...slice].filter((file) => !files.has(file)).sort();
    const extra = [...files].filter((file) => !slice.has(file)).sort();
    if (missing.length > 0 || extra.length > 0) {
      const parts = [];
      if (missing.length > 0) parts.push(`missing ${missing.join(', ')}`);
      if (extra.length > 0) parts.push(`unexpected ${extra.join(', ')}`);
      return { ok: false, reason: `shard ${marker.shard} files do not match the shared plan: ${parts.join('; ')}` };
    }
    for (const file of files) {
      if (ranFiles.has(file)) return { ok: false, reason: `file ${file} ran in more than one shard` };
      ranFiles.add(file);
    }
  }
  const plannedFiles = new Set(first.plan.flat());
  const missingFromRun = [...plannedFiles].filter((file) => !ranFiles.has(file)).sort();
  if (missingFromRun.length > 0) {
    return { ok: false, reason: `files in the shared plan ran in no shard: ${missingFromRun.join(', ')}` };
  }
  for (const marker of markers) {
    if (marker.selected > 0 && !coverageShards.includes(marker.shard)) {
      return {
        ok: false,
        reason: `shard ${marker.shard} selected ${marker.selected} test files but uploaded no coverage`,
      };
    }
  }
  const ran = markers.filter((marker) => marker.selected > 0).length;
  return {
    ok: true,
    reason: ran === 0 ? 'no shard selected tests' : `${ran} shard(s) uploaded coverage`,
  };
}

async function filesUnder(dir, shardOf) {
  const found = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return found;
    throw error;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await filesUnder(full, shardOf);
      found.push(...nested);
    } else if (shardOf(entry.name) !== null || entry.name === '.shard-marker.json' || entry.name === 'cobertura-coverage.xml') {
      found.push(full);
    }
  }
  return found;
}

function shardFromDir(filePath, pattern) {
  const match = pattern.exec(filePath.split(path.sep).join('/'));
  return match === null ? null : Number(match[1]);
}

async function main() {
  const markersDir = arg('--markers');
  const coverageDir = arg('--coverage');
  if (markersDir === null || coverageDir === null) {
    process.stderr.write('Usage: node check-shard-coverage.mjs --markers <dir> --coverage <dir>\n');
    process.exit(1);
  }
  const markerFiles = (await filesUnder(markersDir, () => null)).filter((file) => file.endsWith('.shard-marker.json'));
  const markers = [];
  for (const file of markerFiles) {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error(`marker ${file} is not an object`);
    }
    const row = (parsed);
    if (typeof row.shard !== 'number' || typeof row.selected !== 'number') {
      throw new Error(`marker ${file} is missing shard or selected`);
    }
    markers.push({
      shard: row.shard,
      selected: row.selected,
      files: row.files,
      plan: row.plan,
      planDigest: row.planDigest,
    });
  }
  const coverageFiles = (await filesUnder(coverageDir, () => null)).filter((file) => file.endsWith('cobertura-coverage.xml'));
  const coverageShards = [...new Set(coverageFiles.map((file) => shardFromDir(file, /coverage-vitest-shard-(\d+)/)).filter((id) => id !== null))];
  const result = assessShardCoverage({ markers, coverageShards, total: WEB_SHARD_TOTAL });
  process.stderr.write(`${result.reason}\n`);
  if (!result.ok) process.exit(1);
}

function arg(name) {
  const index = process.argv.indexOf(name);
  if (index === -1 || index + 1 >= process.argv.length) return null;
  return process.argv[index + 1];
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
