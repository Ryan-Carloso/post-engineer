import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '127_native-next-event.sql'), 'utf8');
const check = readFileSync(join(root, 'scripts', 'db', 'check-native-next-event.sql'), 'utf8');

const body = sql.slice(sql.indexOf('as $$'), sql.indexOf('$$;'));

describe('127 native next-event SQL', () => {
  it('replaces the dispatch trigger function', () => {
    expect(sql).toContain('create or replace function public.scheduled_posts_set_dispatch()');
    expect(sql).not.toContain('create function public.scheduled_posts_set_dispatch');
  });

  it('keeps the publish time for the accounts that still publish through the alarm', () => {
    expect(body).toContain("if new.status in ('ready', 'publishing') then");
    expect(body).toContain('greatest(new.slot_at, coalesce(new.publish_not_before, new.slot_at))');
    expect(body).toContain("coalesce(bool_or(jsonb_typeof(elem->'native') is distinct from 'object'), true)");
    expect(body).toContain("least(case when v_alarm_counts then v_alarm end, v_next)");
  });

  it('takes the earliest next event of the accounts that carry one', () => {
    expect(body).toContain('from jsonb_array_elements(new.publish_outcomes) as elem');
    expect(body).toContain("elem->>'nextEventAt'");
    expect(body).toContain('min(');
  });

  it('ignores the accounts that have nothing pending', () => {
    expect(body).toContain("where coalesce(elem->>'status', '') not in ('published', 'failed')");
  });

  it('survives a next event it cannot cast instead of failing the write', () => {
    expect(body).toContain("elem->>'nextEventAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}'");
    expect(body).toContain('exception');
    expect(body).toContain('when invalid_datetime_format or datetime_field_overflow then');
  });

  it('bumps the version only when the wake-up can change', () => {
    expect(body).toContain("tg_op = 'INSERT'");
    expect(body).toContain('v_at is distinct from old.dispatch_at');
    expect(body).toContain('new.status is distinct from old.status');
    expect(body).toContain('old.dispatch_version + 1');
    expect(body).toContain('new.dispatch_set_at := null');
  });

  it('fires when the outcomes change, because they carry the next event', () => {
    expect(sql).toContain('drop trigger if exists scheduled_posts_set_dispatch on public.scheduled_posts');
    expect(sql).toContain(
      'before insert or update of status, slot_at, publish_not_before, publish_outcomes on public.scheduled_posts',
    );
    expect(sql).toContain('for each row execute function public.scheduled_posts_set_dispatch()');
  });

  it('leaves the claim and expiry functions of 118 alone', () => {
    for (const name of ['claim_publish_slot', 'expire_inactive_slot', 'claim_activity_hook']) {
      expect(sql).not.toContain(`function public.${name}(`);
    }
  });

  it('wakes an all-native post at its seeded upload step without a further migration', () => {
    expect(sql).not.toContain('elem->>\'native\' is not null');
    expect(body).toContain('least(case when v_alarm_counts then v_alarm end, v_next)');
    expect(check).toContain('an all-native post seeded for its upload step wakes now, not at its publish time');
    expect(check).toContain('a mixed post seeded for the youtube upload step wakes now');
  });
});
