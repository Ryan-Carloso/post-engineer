type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;

export interface FakeDb {
  tables: Record<string, Row[]>;
  rpc: (name: string, args: Row) => { data: unknown; error: { message: string } | null };
  failOn?: string;
}

function compare(left: unknown, right: unknown): number {
  return String(left).localeCompare(String(right));
}

class FakeQuery implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private filters: Filter[] = [];
  private patch: Row | null = null;
  private max = Number.POSITIVE_INFINITY;
  private single = false;

  constructor(
    private readonly db: FakeDb,
    private readonly table: string,
  ) {}

  select(): this {
    return this;
  }

  update(patch: Row): this {
    this.patch = patch;
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  gt(column: string, value: unknown): this {
    this.filters.push((row) => compare(row[column], value) > 0);
    return this;
  }

  in(column: string, values: unknown[]): this {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }

  not(column: string, operator: string, value: unknown): this {
    if (operator !== 'is' || value !== null) throw new Error('unsupported not filter');
    this.filters.push((row) => row[column] !== null && row[column] !== undefined);
    return this;
  }

  order(): this {
    return this;
  }

  limit(count: number): this {
    this.max = count;
    return this;
  }

  maybeSingle(): this {
    this.single = true;
    return this;
  }

  private run(): { data: unknown; error: { message: string } | null } {
    if (this.db.failOn === this.table) return { data: null, error: { message: `${this.table} is down` } };
    const rows = (this.db.tables[this.table] ?? []).filter((row) => this.filters.every((filter) => filter(row)));
    if (this.patch !== null) {
      for (const row of rows) Object.assign(row, this.patch);
      return { data: null, error: null };
    }
    const sorted = [...rows].sort((a, b) => compare(a.id, b.id)).slice(0, this.max);
    if (this.single) return { data: sorted[0] ?? null, error: null };
    return { data: sorted.map((row) => ({ ...row })), error: null };
  }

  then<A = { data: unknown; error: { message: string } | null }, B = never>(
    resolve?: ((value: { data: unknown; error: { message: string } | null }) => A | PromiseLike<A>) | null,
    reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve(this.run()).then(resolve, reject);
  }
}

export function fakeSupabase(db: FakeDb) {
  const reads: string[] = [];
  const client = {
    from(table: string) {
      reads.push(table);
      return new FakeQuery(db, table);
    },
    async rpc(name: string, args: Row) {
      return db.rpc(name, args);
    },
  };
  return { client, reads };
}

export function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}
