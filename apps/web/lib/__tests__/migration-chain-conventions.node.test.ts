import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { findRepoRoot } from '../../test/repo-root';

const SUPABASE = join(findRepoRoot(import.meta.url), 'supabase');
const MIGRATIONS = readdirSync(join(SUPABASE, 'migrations')).filter((file) => file.endsWith('.sql')).sort();
const README = readFileSync(join(SUPABASE, 'README.md'), 'utf8');

function executableSql(sql: string): string {
  return sql
    .replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

const NON_IDEMPOTENT_DDL = [
  /create (?:unique )?index (?!if not exists)/,
  /create table (?!if not exists)/,
  /add column (?!if not exists)/,
];

function nonIdempotentStatements(sql: string): string[] {
  const statements = executableSql(sql);
  return NON_IDEMPOTENT_DDL.flatMap((pattern) => {
    const match = pattern.exec(statements);
    return match === null ? [] : [statements.slice(match.index, match.index + 60)];
  });
}

function migrationNumber(file: string): string {
  return file.split('_')[0] ?? '';
}

describe('migration chain conventions', () => {
  it('reads the migration chain', () => {
    expect(MIGRATIONS.length).toBeGreaterThan(100);
    expect(MIGRATIONS[0]).toBe('001_schema.sql');
  });

  it('gives every migration its own number', () => {
    const numbers = MIGRATIONS.map(migrationNumber);
    expect(numbers.filter((value, index) => numbers.indexOf(value) !== index)).toEqual([]);
  });

  it('lists every migration file in supabase/README.md', () => {
    expect(MIGRATIONS.filter((file) => !README.includes(`migrations/${file}`))).toEqual([]);
  });

  it('flags DDL that fails on a second run and ignores guarded or quoted text', () => {
    expect(nonIdempotentStatements('create index foo on bar (a);')).toHaveLength(1);
    expect(nonIdempotentStatements('create unique index foo on bar (a);')).toHaveLength(1);
    expect(nonIdempotentStatements('create table foo (a int);')).toHaveLength(1);
    expect(nonIdempotentStatements('alter table foo add column a int;')).toHaveLength(1);
    expect(nonIdempotentStatements('create index if not exists foo on bar (a);')).toEqual([]);
    expect(nonIdempotentStatements("-- create table foo\nexecute 'alter table foo add column a int';")).toEqual([]);
  });

  it('creates tables, indexes and columns idempotently in every migration', () => {
    const offenders = MIGRATIONS.flatMap((file) =>
      nonIdempotentStatements(readFileSync(join(SUPABASE, 'migrations', file), 'utf8')).map((statement) => `${file}: ${statement}`),
    );
    expect(offenders).toEqual([]);
  });
});
