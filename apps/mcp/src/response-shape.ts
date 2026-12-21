export function camelizeKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map((entry) => camelizeKeys(entry)) as unknown as T;
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(source)) {
    if (key === '__proto__') continue;
    out[key.replace(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase())] = camelizeKeys(entry);
  }
  return out as T;
}

function withIdNamed<TRest extends Record<string, unknown>>(
  entry: TRest & { id?: unknown },
  name: string,
): Record<string, unknown> {
  const { id, ...rest } = entry;
  return id === undefined ? { ...rest } : { ...rest, [name]: id };
}

function presentPostRow<TEntry extends { id?: unknown }>(entry: TEntry): Record<string, unknown> {
  const row = withIdNamed(camelizeKeys(entry) as Record<string, unknown> & { id?: unknown }, 'postId');
  if ('slotAt' in row) {
    const { slotAt, ...rest } = row;
    return { ...rest, publishAt: slotAt };
  }
  return row;
}

export function presentPostList<TPayload extends { upcoming?: unknown; recent?: unknown }>(payload: TPayload): TPayload {
  const listing = camelizeKeys(payload) as Record<string, unknown>;
  const row = (entry: unknown) =>
    entry && typeof entry === 'object' ? presentPostRow(entry as { id?: unknown }) : entry;
  for (const key of ['upcoming', 'recent'] as const) {
    const rows = listing[key];
    if (Array.isArray(rows)) listing[key] = rows.map(row);
  }
  return listing as TPayload;
}

const SCHEDULE_ACCOUNT_KEYS: readonly (readonly [provider: string, key: string])[] = [
  ['youtube', 'youtubeAccountIds'],
  ['instagram', 'instagramAccountIds'],
  ['linkedin', 'linkedinAccountIds'],
  ['bluesky', 'blueskyAccountIds'],
  ['threads', 'threadsAccountIds'],
  ['facebook', 'facebookAccountIds'],
  ['pinterest', 'pinterestAccountIds'],
  ['3speak', 'threespeakAccountIds'],
  ['rumble', 'rumbleAccountIds'],
  ['fanvue', 'fanvueAccountIds'],
  ['telegram', 'telegramAccountIds'],
  ['tumblr', 'tumblrAccountIds'],
  ['ghost', 'ghostAccountIds'],
  ['wordpress', 'wordpressAccountIds'],
  ['blogger', 'bloggerAccountIds'],
  ['mastodon', 'mastodonAccountIds'],
];

function presentSchedule<TSchedule extends { id?: unknown; slots?: unknown }>(
  schedule: TSchedule,
): Record<string, unknown> {
  const entry = withIdNamed(camelizeKeys(schedule) as Record<string, unknown> & { id?: unknown }, 'scheduleId');
  const accounts: { provider: string; accountIds: string[] }[] = [];
  for (const [provider, key] of SCHEDULE_ACCOUNT_KEYS) {
    const ids = entry[key];
    delete entry[key];
    if (Array.isArray(ids) && ids.length > 0) accounts.push({ provider, accountIds: ids as string[] });
  }
  entry.accounts = accounts;
  if (Array.isArray(entry.slots)) {
    entry.posts = entry.slots.map((slot) =>
      slot && typeof slot === 'object' ? presentPostRow(slot as { id?: unknown }) : slot,
    );
    delete entry.slots;
  }
  return entry;
}

export function presentScheduleList<TPayload extends { schedules?: unknown }>(payload: TPayload): TPayload {
  const listing = camelizeKeys(payload) as Record<string, unknown>;
  if (Array.isArray(listing.schedules)) {
    listing.schedules = listing.schedules.map((schedule) =>
      schedule && typeof schedule === 'object'
        ? presentSchedule(schedule as { id?: unknown; slots?: unknown })
        : schedule,
    );
  }
  return listing as TPayload;
}

export function presentPostRange<TPayload extends { slots?: unknown }>(payload: TPayload): TPayload {
  const listing = camelizeKeys(payload) as Record<string, unknown>;
  if (Array.isArray(listing.slots)) {
    listing.posts = listing.slots.map((slot) =>
      slot && typeof slot === 'object' ? presentPostRow(slot as { id?: unknown }) : slot,
    );
    delete listing.slots;
  }
  return listing as TPayload;
}
