#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const root = join(HERE, '..', '..', '..');

export const EXPECTATIONS_PATH = 'apps/web/lib/schema-expectations.gen.ts';
export const MISSING_MESSAGE = '[schema-drift] database is behind the code: apply the pending supabase migrations';

const ENTRY = /^\s{2}([a-z0-9_]+): \[(.*)\],$/;
const VALUE = /'([^']*)'/g;
const COLUMNS_SQL = "select table_name || '.' || column_name from information_schema.columns where table_schema = 'public'";

export function parseExpectations(text) {
  const expected = {};
  for (const line of text.split('\n')) {
    const match = ENTRY.exec(line);
    if (match === null) continue;
    expected[match[1]] = [...match[2].matchAll(VALUE)].map((entry) => entry[1]);
  }
  if (Object.keys(expected).length === 0) {
    throw new Error(`${EXPECTATIONS_PATH} has no REQUIRED_COLUMNS entry to check`);
  }
  return expected;
}

export function missingColumns(expected, present) {
  const tables = new Set([...present].map((entry) => entry.split('.')[0]));
  const missing = {};
  for (const [table, columns] of Object.entries(expected)) {
    if (!tables.has(table)) {
      missing[table] = [...columns];
      continue;
    }
    const absent = columns.filter((column) => !present.has(`${table}.${column}`));
    if (absent.length > 0) missing[table] = absent;
  }
  return missing;
}

export function describeDrift(missing) {
  return Object.entries(missing)
    .map(([table, columns]) => columns.map((column) => `${table}.${column}`).join(', '))
    .join(', ');
}

export function psqlFailureMessage(error) {
  const stderr = String(error.stderr ?? '')
    .trim()
    .split('\n')[0]
    .trim();
  return stderr === '' ? `[schema-drift] psql failed: ${String(error.code ?? 'unknown')}` : `[schema-drift] psql failed: ${stderr}`;
}

export function psqlColumns({ host, password }) {
  let output;
  try {
    output = execFileSync('psql', ['-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', COLUMNS_SQL], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, PGHOST: host, PGPORT: '5432', PGUSER: 'postgres', PGDATABASE: 'postgres', PGPASSWORD: password },
    });
  } catch (error) {
    throw new Error(psqlFailureMessage(error));
  }
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

export function checkSchema({ expectationsText, columns }) {
  const expected = parseExpectations(expectationsText);
  return missingColumns(expected, new Set(columns));
}

function main() {
  const host = process.env.SUPABASE_DB_HOST;
  const password = process.env.SUPABASE_DB_PASSWORD;
  if (host === undefined || host === '' || password === undefined || password === '') {
    console.error('SUPABASE_DB_HOST and SUPABASE_DB_PASSWORD are required to check the production schema');
    process.exitCode = 1;
    return;
  }
  let columns;
  try {
    columns = psqlColumns({ host, password });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }
  const missing = checkSchema({
    expectationsText: readFileSync(join(root, EXPECTATIONS_PATH), 'utf8'),
    columns,
  });
  const tables = Object.keys(missing);
  if (tables.length === 0) {
    console.log('[schema-drift] the production schema matches the code');
    return;
  }
  console.error(`${MISSING_MESSAGE}: missing ${describeDrift(missing)}`);
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
