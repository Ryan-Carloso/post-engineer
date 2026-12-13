/**
 * The API speaks snake_case and the tools speak camelCase. A listing is where the
 * two meet, so every listing goes through here: the agent reads the same key it
 * will send back, instead of translating `slot_at` into `publishAt` by hand.
 */

/** Deep-copies a payload, turning every `snake_case` key into `camelCase`. */
export function camelizeKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map((entry) => camelizeKeys(entry)) as unknown as T;
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(source)) {
    // A payload from JSON can carry an own "__proto__"; assigning it would replace the prototype.
    if (key === '__proto__') continue;
    out[key.replace(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase())] = camelizeKeys(entry);
  }
  return out as T;
}

/** Renames `id` to the name the tools use for it, keeping the rest of the object. */
function withIdNamed<TRest extends Record<string, unknown>>(
  entry: TRest & { id?: unknown },
  name: string,
): Record<string, unknown> {
  const { id, ...rest } = entry;
  return id === undefined ? { ...rest } : { ...rest, [name]: id };
}

/** One post row, as the posts tool names it: postId, publishAt, scheduleId. */
export function presentPostRow<TEntry extends { id?: unknown }>(entry: TEntry): Record<string, unknown> {
  const row = withIdNamed(camelizeKeys(entry) as Record<string, unknown> & { id?: unknown }, 'postId');
  // The API column is slot_at; the tool names the time it will publish.
  if ('slotAt' in row) {
    const { slotAt, ...rest } = row;
    return { ...rest, publishAt: slotAt };
  }
  return row;
}

/** The whole posts listing, with the same field names the actions take. */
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

/** The account ids of a schedule arrive as one array per network; this lists them as one shape. */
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
];

/** One schedule, with its slots named scheduleId and postId, and one accounts list instead of eleven arrays. */
export function presentSchedule<TSchedule extends { id?: unknown; slots?: unknown }>(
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

/** The schedules listing, keyed the way the schedule actions are. */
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

/** A window of posts: the range listing calls its rows slots, and lists them as posts with postId. */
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
