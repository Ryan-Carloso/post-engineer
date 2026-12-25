import type { PostEngineerClient } from './client.js';
import { scheduleCursor, type listSchedules } from './contracts/schedule.js';
import type { ResponseOf } from './contracts/endpoint.js';

export interface SchedulePageQuery {
  limit: number;
  before?: string;
  personaId?: string;
}

type ScheduleRows = ResponseOf<typeof listSchedules>['schedules'];

interface SchedulePage {
  success: true;
  schedules: ScheduleRows;
  total: number;
  nextBefore: string | null;
}

function pageFromServerWithoutPaging(oldestFirst: ScheduleRows, { limit, before, personaId }: SchedulePageQuery): SchedulePage {
  const newestFirst = oldestFirst.filter((row) => personaId === undefined || row.persona_id === personaId).reverse();
  const start = before === undefined ? 0 : newestFirst.findIndex((row) => scheduleCursor(row) === before) + 1;
  if (before !== undefined && start === 0) {
    throw new Error('before does not match any schedule: call again without before to start from the newest.');
  }
  const schedules = newestFirst.slice(start, start + limit);
  const last = schedules.at(-1);
  return {
    success: true,
    schedules,
    total: newestFirst.length,
    nextBefore: start + limit < newestFirst.length && last !== undefined ? scheduleCursor(last) : null,
  };
}

export async function listSchedulePage(client: PostEngineerClient, query: SchedulePageQuery): Promise<SchedulePage> {
  const { success, schedules, total, nextBefore } = await client.listSchedules(query);
  if (total === undefined || nextBefore === undefined) return pageFromServerWithoutPaging(schedules, query);
  return { success, schedules, total, nextBefore };
}
