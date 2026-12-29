import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';
import { findRepoRoot } from './repo-root';

export type FakeRow = Record<string, unknown>;
type Test = (row: FakeRow) => boolean;

export const SERVER_ROW_CAP = 1000;
const MAX_IDS_IN_URL = 400;

const VIEW_SQL = readFileSync(
  join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '173_scheduled-posts-by-persona.sql'),
  'utf8',
);
const VIEW_COLUMNS = new Set([...VIEW_SQL.matchAll(/^ {4}sp?\.(\w+),?$/gm)].map((match) => match[1]));

function splitTopLevel(text: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of text) {
    if ('([{'.includes(char)) depth += 1;
    if (')]}'.includes(char)) depth -= 1;
    if (char === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts;
}

function holds(value: unknown, json: string): boolean {
  const wanted = JSON.parse(json) as FakeRow[];
  const entries = Array.isArray(value) ? (value as FakeRow[]) : [];
  return wanted.every((item) => entries.some((entry) => Object.entries(item).every(([key, expected]) => entry[key] === expected)));
}

function orTest(filters: string): Test {
  const tests = splitTopLevel(filters).map((filter): Test => {
    const match = /^(\w+)\.(is|in|cs)\.(.*)$/.exec(filter);
    if (match === null) throw new Error(`posts-table-fake: unsupported filter "${filter}"`);
    const [, column, operator, operand] = match;
    if (operator === 'is' && operand === 'null') return (row) => row[column] === null;
    if (operator === 'in') return (row) => operand.slice(1, -1).split(',').includes(String(row[column]));
    if (operator === 'cs') return (row) => holds(row[column], operand);
    throw new Error(`posts-table-fake: unsupported filter "${filter}"`);
  });
  return (row) => tests.some((test) => test(row));
}

export function postsTableFake({ posts, schedules, dismissals = [] }: { posts: FakeRow[]; schedules: FakeRow[]; dismissals?: FakeRow[] }) {
  const scheduleOf = new Map(schedules.map((schedule) => [schedule.id, schedule]));
  const tables: Record<string, FakeRow[]> = {
    scheduled_posts: posts,
    schedules,
    slot_attention_dismissals: dismissals,
    attention_mutes: [],
    scheduled_posts_by_persona: posts.flatMap((post) => {
      const schedule = scheduleOf.get(post.schedule_id);
      return schedule === undefined ? [] : [{ ...post, persona_id: schedule.persona_id }];
    }),
  };
  const from = vi.fn((table: string) => {
    const rows = tables[table];
    if (rows === undefined) throw new Error(`posts-table-fake: unknown table "${table}"`);
    const tests: Test[] = [];
    const sorts: { column: string; ascending: boolean }[] = [];
    let columns: string[] = [];
    let limit = SERVER_ROW_CAP;
    let rangeFrom = 0;
    let error: { message: string } | null = null;
    const answer = () => {
      if (error !== null) return { data: null, error };
      const data = rows
        .filter((row) => tests.every((test) => test(row)))
        .sort((a, b) => {
          for (const { column, ascending } of sorts) {
            const order = String(a[column]).localeCompare(String(b[column]));
            if (order !== 0) return ascending ? order : -order;
          }
          return 0;
        })
        .slice(rangeFrom, rangeFrom + Math.min(limit, SERVER_ROW_CAP))
        .map((row) => Object.fromEntries(columns.filter((column) => column in row).map((column) => [column, row[column]])));
      return { data, error: null };
    };
    const where = (test: Test) => {
      tests.push(test);
      return builder;
    };
    const builder = {
      select: (list: string) => {
        columns = list.split(',').map((column) => column.trim());
        const missing = table === 'scheduled_posts_by_persona' ? columns.find((column) => !VIEW_COLUMNS.has(column)) : undefined;
        if (missing !== undefined) error = { message: `column ${table}.${missing} does not exist` };
        return builder;
      },
      eq: (column: string, value: unknown) => where((row) => row[column] === value),
      is: (column: string, value: null) => where((row) => row[column] === value),
      in: (column: string, values: unknown[]) => {
        if (values.length > MAX_IDS_IN_URL) error = { message: 'request URL too long' };
        return where((row) => values.includes(row[column]));
      },
      or: (filters: string) => where(orTest(filters)),
      contains: (column: string, json: string) => where((row) => holds(row[column], json)),
      gte: (column: string, value: string) => where((row) => Date.parse(String(row[column])) >= Date.parse(value)),
      lt: (column: string, value: string) => where((row) => Date.parse(String(row[column])) < Date.parse(value)),
      order: (column: string, options?: { ascending?: boolean }) => {
        sorts.push({ column, ascending: options?.ascending !== false });
        return builder;
      },
      limit: (count: number) => {
        limit = count;
        return builder;
      },
      range: (from: number, to: number) => {
        rangeFrom = from;
        limit = to - from + 1;
        return builder;
      },
      then: <T>(resolve: (value: ReturnType<typeof answer>) => T) => Promise.resolve(answer()).then(resolve),
    };
    return builder;
  });
  return { from };
}
