import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import { CAPTION_TEXT_MAX_STORAGE_DAYS } from '@/lib/youtube-captions';
import {
  CAPTION_DUE_AFTER_HOURS,
  CAPTION_LOOKBACK_HOURS,
  CAPTION_MAX_ATTEMPTS,
  POST_CAPTION_NO_VIDEO_STATUSES,
  POST_CAPTION_RETRY_STATUSES,
  POST_CAPTION_STATUSES,
} from '@/lib/post-captions/caption-schedule';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '148_post-captions.sql'), 'utf8');
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');
const ci = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8')) as {
  tables: Record<string, { rls: boolean; columns: Array<{ name: string; notNull: boolean }>; policies: Record<string, { cmd: string }> }>;
};
const SERVICE_FUNCTIONS = [
  'post_caption_video_url(jsonb)',
  'find_user_captions_due(uuid, timestamptz, integer)',
  'next_caption_event(uuid, timestamptz)',
  'purge_expired_caption_text(timestamptz, uuid)',
  'plan_metrics_alarm(uuid, timestamptz, boolean)',
];

function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(', ');
}

describe('supabase/migrations/148_post-captions.sql', () => {
  it('keeps one caption per post that goes with the post', () => {
    expect(sql).toContain('create table if not exists public.post_captions');
    expect(sql).toContain('scheduled_post_id uuid primary key');
    expect(sql).toContain('references public.scheduled_posts(id) on delete cascade');
    expect(sql).toContain('foreign key (user_id) references public.user_profiles(id) on delete cascade');
  });

  it('stores no video id only for a post whose video the code could not read', () => {
    expect(sql).toContain('  video_id text,');
    expect(sql).toContain(
      `check (case when video_id is null then status = ${quoted(POST_CAPTION_NO_VIDEO_STATUSES)} else video_id ~ '^[A-Za-z0-9_-]{11}$' end)`,
    );
  });

  it('caps the functions the alarm and the fire call at a 30s statement timeout', () => {
    for (const fn of SERVICE_FUNCTIONS.filter((name) => !name.startsWith('post_caption_video_url'))) {
      expect(sql).toContain(`alter function public.${fn} set statement_timeout = '30s';`);
    }
  });

  it('mirrors the statuses, retries and attempt bound of the code', () => {
    expect(sql).toContain(`check (status in (${quoted(POST_CAPTION_STATUSES)}))`);
    expect(sql).toContain(`check (next_attempt_at is null or status in (${quoted(POST_CAPTION_RETRY_STATUSES)}))`);
    expect(sql).toContain(`check (attempts between 1 and ${CAPTION_MAX_ATTEMPTS})`);
  });

  it('never lets raw caption text outlive the YouTube storage limit', () => {
    expect(sql).toContain(`text_purge_after <= fetched_at + interval '${CAPTION_TEXT_MAX_STORAGE_DAYS * 24} hours'`);
    expect(sql).toContain('set raw_text = null');
    expect(sql).toContain('v_next_mark := least(v_next_mark, public.next_caption_event(p_user_id, p_now));');
    expect(sql).toContain('where pc.user_id = p_user_id and pc.raw_text is not null');
  });

  it('lists captions between the 3-day mark and the lookback', () => {
    expect(sql).toContain(`sp.published_at <= p_now - interval '${CAPTION_DUE_AFTER_HOURS} hours'`);
    expect(sql).toContain(`sp.published_at > p_now - interval '${CAPTION_LOOKBACK_HOURS} hours'`);
    expect(sql).toContain('(pc.scheduled_post_id is null or pc.next_attempt_at <= p_now)');
  });

  it('lets owners read their captions and nobody write through the client', () => {
    expect(sql).toContain('alter table public.post_captions enable row level security;');
    expect(sql).toContain('for select to authenticated using (auth.uid() = user_id)');
    expect(sql).toContain('revoke all on table public.post_captions from anon, authenticated;');
    expect(sql.match(/grant [^;]+ on table [^;]+;/g)).toEqual(['grant select on table public.post_captions to authenticated;']);
  });

  it('runs every function for the service role only', () => {
    for (const fn of SERVICE_FUNCTIONS) {
      expect(sql).toContain(`revoke execute on function public.${fn} from anon;`);
      expect(sql).toContain(`revoke execute on function public.${fn} from authenticated;`);
      expect(sql).toContain(`grant execute on function public.${fn} to service_role;`);
    }
    expect(sql.match(/grant execute on function [^;]+;/g)).toHaveLength(SERVICE_FUNCTIONS.length);
  });

  it('is documented, pinned in CI and in the schema snapshot', () => {
    expect(readme).toContain('`migrations/148_post-captions.sql`');
    expect(ci).toContain('-f scripts/db/check-post-captions.sql');
    const table = snapshot.tables.post_captions;
    expect(table.rls).toBe(true);
    expect(Object.values(table.policies).map((policy) => policy.cmd)).toEqual(['r', '*']);
    expect(table.columns.find((column) => column.name === 'raw_text')?.notNull).toBe(false);
  });
});
