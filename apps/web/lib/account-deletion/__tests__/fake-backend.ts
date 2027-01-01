import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;
interface Failure {
  message: string;
  status?: number;
}
interface Link {
  column: string;
  parent: string;
  action: string;
  required: boolean;
}

interface Snapshot {
  tables: Record<string, { columns: Array<{ name: string; notNull: boolean }>; constraints: Record<string, string> }>;
}

const snapshot = JSON.parse(
  readFileSync(path.join(findRepoRoot(import.meta.url), 'supabase', 'schema.snapshot.json'), 'utf8'),
) as Snapshot;

export const TABLES = Object.keys(snapshot.tables);

export function columnsOf(table: string): string[] {
  return snapshot.tables[table].columns.map((column) => column.name);
}

export function linksOf(table: string): Link[] {
  const { constraints, columns } = snapshot.tables[table];
  return Object.values(constraints).flatMap((definition) => {
    const match = /^FOREIGN KEY \((\w+)\) REFERENCES (\w+)\(\w+\) ON DELETE (CASCADE|SET NULL)/.exec(definition);
    if (match === null) return [];
    const required = columns.some((column) => column.name === match[1] && column.notNull);
    return [{ column: match[1], parent: match[2], action: match[3], required }];
  });
}

const COMPARE: Record<string, (value: unknown, bound: string) => boolean> = {
  eq: (value, bound) => String(value) === bound,
  neq: (value, bound) => value !== null && value !== undefined && String(value) !== bound,
  gt: (value, bound) => typeof value === 'string' && value > bound,
  lte: (value, bound) => typeof value === 'string' && value <= bound,
  is: (value, bound) => bound === 'null' && (value === null || value === undefined),
};

function orFilter(expression: string): Filter {
  const parts = expression.split(',').map((part) => {
    const [column, operator, ...bound] = part.split('.');
    return (row: Row) => COMPARE[operator](row[column], bound.join('.'));
  });
  return (row) => parts.some((part) => part(row));
}

export class FakeBackend {
  readonly rows: Record<string, Row[]> = Object.fromEntries(TABLES.map((table) => [table, []]));
  readonly authUsers = new Set<string>();
  readonly r2 = new Set<string>();
  readonly legacy: Record<string, Set<string>> = { videos: new Set(), personas: new Set(), uploads: new Set() };
  readonly calls: string[] = [];
  readonly failures = new Map<string, Failure>();
  r2PageSize = 1000;
  listXml: ((prefix: string) => string) | null = null;
  beforeCall: (call: string) => void = () => undefined;

  private record(call: string): Failure | null {
    this.beforeCall(call);
    this.calls.push(call);
    return this.failures.get(call) ?? null;
  }

  private remove(table: string, doomed: Row[]): void {
    this.rows[table] = this.rows[table].filter((row) => !doomed.includes(row));
    for (const child of TABLES) {
      for (const link of linksOf(child).filter((item) => item.parent === table)) {
        const ids = new Set(doomed.map((row) => row.id));
        const linked = this.rows[child].filter((row) => ids.has(row[link.column]));
        if (linked.length === 0) continue;
        if (link.action === 'CASCADE') this.remove(child, linked);
        else linked.forEach((row) => { row[link.column] = null; });
      }
    }
  }

  private query(table: string) {
    const filters: Filter[] = [];
    let operation = 'select';
    let patch: Row = {};
    let max = 1000;
    let sorted = false;
    const run = () => {
      const failure = this.record(`${operation} ${table}`);
      if (failure !== null) return { data: null, error: failure };
      let found = this.rows[table].filter((row) => filters.every((filter) => filter(row)));
      if (sorted) found = [...found].sort((a, b) => String(a.id).localeCompare(String(b.id)));
      if (operation === 'delete') this.remove(table, found);
      else if (operation === 'update') found.forEach((row) => Object.assign(row, patch));
      else found = found.slice(0, max);
      return { data: found.map((row) => ({ ...row })), error: null };
    };
    const where = (operator: string) => (column: string, bound: unknown) => {
      filters.push((row) => COMPARE[operator](row[column], String(bound)));
      return builder;
    };
    const builder = {
      select: () => builder,
      delete: () => { operation = 'delete'; return builder; },
      upsert: async (row: Row) => {
        const failure = this.record(`upsert ${table}`);
        if (failure === null && !this.rows[table].some((item) => item.id === row.id)) {
          this.rows[table].push({ access_until: '2099-01-01T00:00:00.000Z', ...row });
        }
        return { error: failure };
      },
      update: (values: Row) => { operation = 'update'; patch = values; return builder; },
      eq: where('eq'),
      gt: where('gt'),
      lte: where('lte'),
      in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return builder; },
      or: (expression: string) => { filters.push(orFilter(expression)); return builder; },
      order: () => { sorted = true; return builder; },
      limit: (count: number) => { max = count; return builder; },
      maybeSingle: async () => {
        const { data, error } = run();
        return { data: data === null ? null : (data[0] ?? null), error };
      },
      then: (resolve: (value: ReturnType<typeof run>) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve().then(run).then(resolve, reject),
    };
    return builder;
  }

  readonly client = {
    from: (table: string) => this.query(table),
    rpc: async (name: string, args: { p_user_id: string; p_paused_at?: string }) => {
      const error = this.record(`rpc ${name}`);
      const profile = this.rows.user_profiles.find((row) => row.id === args.p_user_id);
      if (error !== null || profile === undefined) return { data: null, error };
      const paused = typeof profile.access_paused_at === 'string' && profile.access_paused_at === profile.access_until;
      if (name === 'pause_access') {
        const pausedAt = new Date().toISOString();
        if (!paused) profile.access_before_pause = profile.access_until;
        Object.assign(profile, { access_paused_at: pausedAt, access_until: pausedAt });
        return { data: pausedAt, error };
      }
      const resumed = paused && (args.p_paused_at === undefined || args.p_paused_at === profile.access_paused_at);
      if (resumed) {
        Object.assign(profile, { access_until: profile.access_before_pause, access_paused_at: null, access_before_pause: null });
      }
      return { data: resumed, error };
    },
    storage: { from: (bucket: string) => this.bucket(bucket) },
    auth: {
      admin: {
        getUserById: async (userId: string) => {
          const failure = this.record('getUserById');
          if (failure !== null) return { data: { user: null }, error: failure };
          if (this.authUsers.has(userId)) return { data: { user: { id: userId } }, error: null };
          return { data: { user: null }, error: { message: 'User not found', status: 404 } };
        },
        deleteUser: async (userId: string) => {
          const failure = this.record('deleteUser');
          if (failure !== null) return { error: failure };
          return { error: this.authUsers.delete(userId) ? null : { message: 'User not found', status: 404 } };
        },
      },
    },
  };

  private bucket(name: string) {
    return {
      list: async (folder: string, options: { limit: number }) => {
        const error = this.record(`list bucket ${name}`);
        if (error !== null) return { data: null, error };
        const entries = new Map<string, { name: string; id: string | null }>();
        for (const key of this.legacy[name]) {
          if (!key.startsWith(`${folder}/`)) continue;
          const [first, ...rest] = key.slice(folder.length + 1).split('/');
          entries.set(first, { name: first, id: rest.length === 0 ? key : null });
        }
        return { data: [...entries.values()].slice(0, options.limit), error: null };
      },
      remove: async (paths: string[]) => {
        const error = this.record(`remove bucket ${name}`);
        if (error === null) paths.forEach((key) => this.legacy[name].delete(key));
        return { data: [], error };
      },
    };
  }

  readonly fetch = async (input: Request): Promise<Response> => {
    const url = new URL(input.url);
    if (input.method === 'DELETE') {
      const failure = this.record('r2 delete');
      if (failure !== null) return new Response(null, { status: 500 });
      this.r2.delete(decodeURIComponent(url.pathname.replace('/videos/', '')));
      return new Response(null, { status: 204 });
    }
    const failure = this.record('r2 list');
    if (failure !== null) return new Response(null, { status: 500 });
    const prefix = String(url.searchParams.get('prefix'));
    if (this.listXml !== null) return new Response(this.listXml(prefix));
    const matching = [...this.r2].filter((key) => key.startsWith(prefix)).sort();
    return new Response(listingXml(matching.slice(0, this.r2PageSize), matching.length > this.r2PageSize));
  };
}

export function listingXml(keys: string[], truncated = false, keyCount = keys.length): string {
  const escape = (key: string) => key.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/'/g, '&#39;');
  const contents = keys.map((key) => `<Contents><Key>${escape(key)}</Key></Contents>`).join('');
  return `<ListBucketResult><KeyCount>${keyCount}</KeyCount><IsTruncated>${truncated}</IsTruncated>${contents}</ListBucketResult>`;
}
