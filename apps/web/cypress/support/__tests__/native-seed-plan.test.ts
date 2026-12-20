import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PublishPlanError, validatePublishPlan } from '@/lib/publisher/plan';
import { publishScheduleFromRow, validateStoredPublishSlot } from '@/lib/publisher/required-fields';
import { SEED_ACCOUNTS, personaRow, scheduleRow, scenarioSlotRow, seedScenarioNames } from '../native-seed/rows';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2031-05-06T07:08:09.000Z');
const encrypt = (payload: { access_token: string }): string => `encrypted:${payload.access_token}`;

interface Binding {
  provider: string;
  provider_account_id: string;
}

function clientWithBindings(bindings: Binding[]): SupabaseClient {
  const upload = { declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: 1 };
  const from = (table: string) => {
    const rows = table === 'video_uploads' ? upload : bindings;
    const query = {
      select: () => query,
      eq: () => query,
      in: async () => ({ data: rows, error: null }),
      maybeSingle: async () => ({ data: table === 'video_uploads' ? upload : null, error: null }),
      then: (
        resolve: (value: { data: unknown; error: null }) => unknown,
        reject?: (reason: unknown) => unknown,
      ) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
    };
    return query;
  };
  return { from } as unknown as SupabaseClient;
}

const BINDINGS: Binding[] = SEED_ACCOUNTS.map((account) => ({
  provider: account.provider,
  provider_account_id: account.accountId,
}));

function slotOf(scenario: string): Record<string, unknown> {
  return scenarioSlotRow({ userId: USER_ID, now: NOW, scenario, encrypt }).body;
}

describe('native E2E seed against the publish plan', () => {
  it('binds every seeded account to the seeded persona', () => {
    const schedule = publishScheduleFromRow(scheduleRow(USER_ID).body);
    expect(schedule.personaId).toBe(personaRow(USER_ID).body.id);
    expect(schedule.providers).toEqual(SEED_ACCOUNTS.map((account) => account.provider));
    validatePublishPlan(schedule, 'a title', 'a description', null);
  });

  it('passes the stored publish plan the PATCH route validates before any network edit', async () => {
    for (const scenario of seedScenarioNames()) {
      const slot = slotOf(scenario);
      await expect(
        validateStoredPublishSlot(
          clientWithBindings(BINDINGS),
          {
            title: String(slot.title),
            description: String(slot.description),
            media_kind: String(slot.media_kind),
            media_ref: String(slot.media_ref),
            media_content_type: String(slot.media_content_type),
            youtube_tags: slot.youtube_tags as string[],
            youtube_privacy: String(slot.youtube_privacy),
          },
          scheduleRow(USER_ID).body,
        ),
      ).resolves.toBeUndefined();
    }
  });

  it('refuses the plan when an account is not bound, like the route does', async () => {
    const slot = slotOf('edit');
    await expect(
      validateStoredPublishSlot(
        clientWithBindings(BINDINGS.slice(1)),
        {
          title: String(slot.title),
          description: String(slot.description),
          media_kind: String(slot.media_kind),
          media_ref: String(slot.media_ref),
          youtube_tags: slot.youtube_tags as string[],
          youtube_privacy: String(slot.youtube_privacy),
        },
        scheduleRow(USER_ID).body,
      ),
    ).rejects.toBeInstanceOf(PublishPlanError);
  });
});
