import { TABLES, columnsOf, linksOf, type FakeBackend } from './fake-backend';

const FAR_FUTURE = '2099-01-01T00:00:00.000Z';

const PRESETS: Record<string, Record<string, unknown>> = {
  user_profiles: { access_until: FAR_FUTURE },
  scheduled_posts: { status: 'ready', publish_not_before: null, publish_outcomes: [] },
  social_accounts: { provider: 'youtube', needs_reconnect: false },
  video_uploads: { status: 'ready', created_at: '2026-01-01T00:00:00.000Z' },
  whop_connections: { encrypted_tokens: 'sealed' },
};

export function idOf(table: string, userId: string): string {
  return table === 'user_profiles' ? userId : `${table}:${userId}`;
}

export function accountTables(): string[] {
  const found = new Set(['user_profiles']);
  for (const table of TABLES) {
    if (columnsOf(table).some((column) => column === 'user_id' || column === 'owner_id')) found.add(table);
  }
  for (let size = 0; size !== found.size; ) {
    size = found.size;
    for (const table of TABLES) if (linksOf(table).some((link) => found.has(link.parent))) found.add(table);
  }
  return [...found];
}

export function seedAccount(backend: FakeBackend, userId: string): void {
  for (const table of accountTables()) {
    const row: Record<string, unknown> = { id: idOf(table, userId) };
    for (const column of columnsOf(table)) if (column === 'user_id' || column === 'owner_id') row[column] = userId;
    for (const link of linksOf(table)) row[link.column] = link.required ? idOf(link.parent, userId) : null;
    row.id = idOf(table, userId);
    backend.rows[table].push({ ...row, ...PRESETS[table] });
  }
  backend.authUsers.add(userId);
  for (const key of [`${userId}/video-uploads/a.mp4`, `personas/${userId}/p/photo & 'me'.png`, `uploads/scheduled-media/${userId}/i.png`]) {
    backend.r2.add(key);
  }
  backend.legacy.videos.add(`${userId}/persona/task/final-1.mp4`);
  backend.legacy.personas.add(`${userId}/photo.png`);
  backend.legacy.uploads.add(`scheduled-media/${userId}/legacy.png`);
}
