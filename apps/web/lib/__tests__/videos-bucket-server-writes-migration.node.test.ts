import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

const sql = readFileSync(
  join(findRepoRoot(import.meta.url), 'supabase', 'migrations', '189_videos-bucket-server-writes-only.sql'),
  'utf8',
);

describe('supabase/migrations/189_videos-bucket-server-writes-only.sql', () => {
  it('drops both signed-in write policies from 014 and adds none back', () => {
    expect(sql).toContain('drop policy if exists "videos_insert_own" on storage.objects');
    expect(sql).toContain('drop policy if exists "videos_update_own" on storage.objects');
    expect(sql).not.toMatch(/create policy/i);
  });

  it('keeps the owner select policy untouched', () => {
    expect(sql).not.toContain('drop policy if exists "videos_select_own"');
    expect(sql).not.toContain('drop policy if exists "videos_delete_own"');
  });

  it('caps the bucket at the app limit with the signed-upload media types', () => {
    expect(sql).toContain('add column if not exists file_size_limit bigint');
    expect(sql).toContain('add column if not exists allowed_mime_types text[]');
    expect(sql).toContain('file_size_limit = 200 * 1024 * 1024');
    expect(sql).toContain(
      "allowed_mime_types = array['video/mp4', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp']",
    );
    expect(sql).toContain("where id = 'videos'");
  });
});
