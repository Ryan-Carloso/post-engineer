#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const root = join(HERE, '..', '..', '..');

export const EXPECTATIONS_PATH = 'apps/web/lib/schema-expectations.gen.ts';
export const MISSING_MESSAGE = '[schema-drift] database is behind the code: apply the pending supabase migrations';
export const COLUMNS_SQL = "select table_name || '.' || column_name as entry from information_schema.columns where table_schema = 'public'";

const ENTRY = /^\s{2}([a-z0-9_]+): \[(.*)\],$/;
const VALUE = /'([^']*)'/g;
const QUERY_TIMEOUT_MS = 30_000;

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

export function parseColumnRows(payload) {
  if (!Array.isArray(payload)) {
    throw new Error('[schema-drift] unexpected Management API response: expected an array of column rows');
  }
  return payload.map((row) => {
    if (row === null || typeof row !== 'object' || typeof row.entry !== 'string') {
      throw new Error('[schema-drift] unexpected Management API response: every row must carry a string entry');
    }
    return row.entry;
  });
}

function scrubbedDetail(text, accessToken) {
  const firstLine = text.trim().split('\n')[0].trim();
  const scrubbed = accessToken === '' ? firstLine : firstLine.split(accessToken).join('[redacted]');
  return scrubbed.slice(0, 200);
}

export async function managementApiColumns({ projectRef, accessToken, fetchImpl = fetch }) {
  let response;
  try {
    response = await fetchImpl(`https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/database/query/read-only`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: COLUMNS_SQL }),
      signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
    });
  } catch (error) {
    const detail = scrubbedDetail(error instanceof Error ? error.message : String(error), accessToken);
    throw new Error(`[schema-drift] Management API query failed: ${detail}`);
  }
  const body = await response.text();
  if (!response.ok) {
    const detail = scrubbedDetail(body, accessToken);
    throw new Error(`[schema-drift] Management API query failed: HTTP ${response.status}${detail === '' ? '' : `: ${detail}`}`);
  }
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error('[schema-drift] Management API query failed: response is not valid JSON');
  }
  return parseColumnRows(payload);
}

export function checkSchema({ expectationsText, columns }) {
  const expected = parseExpectations(expectationsText);
  return missingColumns(expected, new Set(columns));
}

async function main() {
  const projectRef = process.env.SUPABASE_PROJECT_ID;
  const accessToken = process.env.SUPABASE_ACCESS_TOKEN;
  if (projectRef === undefined || projectRef === '' || accessToken === undefined || accessToken === '') {
    console.error('SUPABASE_PROJECT_ID and SUPABASE_ACCESS_TOKEN are required to check the production schema');
    process.exitCode = 1;
    return;
  }
  let columns;
  try {
    columns = await managementApiColumns({ projectRef, accessToken });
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

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
