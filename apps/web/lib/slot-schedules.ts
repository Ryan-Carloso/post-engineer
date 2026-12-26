import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { SCHEDULE_ACCOUNT_COLUMNS } from '@/lib/contracts/providers';
import type { SlotSchedule } from '@/lib/schedule-status';

const ACCOUNT_COLUMNS = Object.values(SCHEDULE_ACCOUNT_COLUMNS);
const NULLABLE_ACCOUNT_COLUMNS = new Set<string>(
  (['tumblr', 'wordpress', 'blogger', 'mastodon', 'devto', 'hashnode'] as const).map(
    (provider) => SCHEDULE_ACCOUNT_COLUMNS[provider],
  ),
);
const SCHEDULE_SELECT = ['id', 'persona_id', 'providers', ...ACCOUNT_COLUMNS].join(', ');
const SCHEDULE_IDS_PER_URL = 200;

const IdsSchema = z.array(z.string());
const ScheduleRowsSchema = z.array(
  z
    .object({ id: z.string(), persona_id: z.string().nullable(), providers: IdsSchema })
    .catchall(z.unknown()),
);

function accountIdsOf(row: Record<string, unknown>): string[] | Error {
  const accountIds: string[] = [];
  for (const column of ACCOUNT_COLUMNS) {
    const value = row[column];
    if ((value === null || value === undefined) && NULLABLE_ACCOUNT_COLUMNS.has(column)) continue;
    const parsed = IdsSchema.safeParse(value);
    if (!parsed.success) {
      return new Error('slot schedules read failed: unexpected schedule row shape', { cause: parsed.error });
    }
    accountIds.push(...parsed.data);
  }
  return accountIds;
}

export async function readSlotSchedules(
  supabase: SupabaseClient,
  userId: string,
  slots: readonly { schedule_id: string }[],
): Promise<Map<string, SlotSchedule> | Error> {
  const ids = [...new Set(slots.map((slot) => slot.schedule_id))];
  const reads = await Promise.all(
    Array.from({ length: Math.ceil(ids.length / SCHEDULE_IDS_PER_URL) }, (_, batch) =>
      supabase
        .from('schedules')
        .select(SCHEDULE_SELECT)
        .eq('user_id', userId)
        .in('id', ids.slice(batch * SCHEDULE_IDS_PER_URL, (batch + 1) * SCHEDULE_IDS_PER_URL)),
    ),
  );
  const schedules = new Map<string, SlotSchedule>();
  for (const { data, error } of reads) {
    if (error) return new Error(`slot schedules read failed: ${error.message}`, { cause: error });
    const parsed = ScheduleRowsSchema.safeParse(data);
    if (!parsed.success) {
      return new Error('slot schedules read failed: unexpected schedule row shape', { cause: parsed.error });
    }
    for (const row of parsed.data) {
      const accountIds = accountIdsOf(row);
      if (accountIds instanceof Error) return accountIds;
      schedules.set(row.id, { personaId: row.persona_id, providers: row.providers, accountIds });
    }
  }
  return schedules;
}
