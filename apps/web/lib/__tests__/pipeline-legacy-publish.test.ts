import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { resolveDirectPublishGate, resolvePublishExistingGate, validateDirectPersonaBinding } from '@/lib/pipeline-legacy-publish';

const KEY_ID = 'key-1';
const PERSONA_AUTO = '11111111-1111-4111-8111-111111111111';
const PERSONA_MANUAL = '22222222-2222-4222-8222-222222222222';

function supabaseMock(grants: Record<string, { scopes: string[]; requiresApproval: boolean }>, accounts: Record<string, Record<string, string[]>>): SupabaseClient {
  return {
    from: vi.fn((table: string) => {
      if (table === 'api_key_persona_permissions') {
        return {
          select: () => ({
            eq: async () => ({
              data: Object.entries(grants).map(([personaId, grant]) => ({ api_key_id: KEY_ID, persona_id: personaId, scopes: grant.scopes, requires_approval: grant.requiresApproval })),
              error: null,
            }),
          }),
        };
      }
      if (table === 'personas') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { id: PERSONA_AUTO }, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'persona_default_accounts') {
        return {
          select: () => ({
            eq: async (_column: string, personaId: string) => ({
              data: Object.entries(accounts[personaId] ?? {}).flatMap(([provider, ids]) =>
                ids.map((provider_account_id) => ({ provider, provider_account_id })),
              ),
              error: null,
            }),
            in: async () => ({
              data: Object.entries(accounts).flatMap(([personaId, byProvider]) =>
                Object.entries(byProvider).flatMap(([provider, ids]) =>
                  ids.map((provider_account_id) => ({ persona_id: personaId, provider, provider_account_id })),
                ),
              ),
              error: null,
            }),
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    }),
  } as unknown as SupabaseClient;
}

const ALL_SCOPES = ['scripts:create', 'videos:upload', 'approve', 'schedule', 'publish'];
const AUTO_GRANTS = { [PERSONA_AUTO]: { scopes: ALL_SCOPES, requiresApproval: false } };
const MANUAL_GRANTS = { [PERSONA_MANUAL]: { scopes: ALL_SCOPES, requiresApproval: true } };
const MIXED_GRANTS = { ...AUTO_GRANTS, ...MANUAL_GRANTS };
const AUTO_ACCOUNTS = { [PERSONA_AUTO]: { youtube: ['ch-auto'] } };
const MANUAL_ACCOUNTS = { [PERSONA_MANUAL]: { youtube: ['ch-manual'] } };

describe('resolvePublishExistingGate', () => {
  it('lets a web session publish as yolo', async () => {
    const gate = await resolvePublishExistingGate(supabaseMock({}, {}), { userId: 'user-1' }, PERSONA_AUTO, 'asap');
    expect(gate).toEqual({ ok: true, approvalMode: 'yolo' });
  });

  it('lets a fully permitted persona publish now', async () => {
    const gate = await resolvePublishExistingGate(
      supabaseMock(AUTO_GRANTS, {}),
      { userId: 'user-1', isApiKey: true, keyId: KEY_ID, approvalMode: 'approval' },
      PERSONA_AUTO,
      'asap',
    );
    expect(gate).toEqual({ ok: true, approvalMode: 'yolo' });
  });

  it('holds a publish-capable persona for approval on asap and scheduled when requiresApproval is on', async () => {
    const supabase = supabaseMock(MANUAL_GRANTS, {});
    const auth = { userId: 'user-1', isApiKey: true, keyId: KEY_ID, approvalMode: 'approval' as const };
    expect(await resolvePublishExistingGate(supabase, auth, PERSONA_MANUAL, 'asap')).toEqual({
      ok: true,
      approvalMode: 'approval',
    });
    expect(await resolvePublishExistingGate(supabase, auth, PERSONA_MANUAL, 'scheduled')).toEqual({
      ok: true,
      approvalMode: 'approval',
    });
  });

  it('denies asap when the persona has neither schedule nor publish', async () => {
    const gate = await resolvePublishExistingGate(
      supabaseMock({ [PERSONA_MANUAL]: { scopes: ['scripts:create', 'videos:upload'], requiresApproval: true } }, {}),
      { userId: 'user-1', isApiKey: true, keyId: KEY_ID },
      PERSONA_MANUAL,
      'asap',
    );
    expect(gate).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: `Missing scope publish for persona ${PERSONA_MANUAL}.`,
        code: 'missing_scope',
        personaId: PERSONA_MANUAL,
        scope: 'publish',
      },
    });
  });

  it('denies a persona the key cannot use at all', async () => {
    const gate = await resolvePublishExistingGate(
      supabaseMock(AUTO_GRANTS, {}),
      { userId: 'user-1', isApiKey: true, keyId: KEY_ID },
      PERSONA_MANUAL,
      'scheduled',
    );
    expect(gate).toEqual({
      ok: false,
      failure: {
        status: 403,
        error: `Missing scope schedule for persona ${PERSONA_MANUAL}.`,
        code: 'missing_scope',
        personaId: PERSONA_MANUAL,
        scope: 'schedule',
      },
    });
  });

  it('denies a key with no permission rows', async () => {
    const gate = await resolvePublishExistingGate(
      supabaseMock({}, {}),
      { userId: 'user-1', isApiKey: true, keyId: KEY_ID, approvalMode: 'yolo' },
      PERSONA_AUTO,
      'asap',
    );
    expect(gate).toEqual({ ok: false, failure: { status: 403, error: 'API key has no persona permissions.' } });
  });
});

describe('resolveDirectPublishGate', () => {
  it('lets a web session publish as yolo', async () => {
    const gate = await resolveDirectPublishGate(supabaseMock({}, {}), { userId: 'user-1' }, PERSONA_AUTO);
    expect(gate).toEqual({ ok: true, approvalMode: 'yolo' });
  });

  it('lets a mixed key publish under its automatic persona', async () => {
    const gate = await resolveDirectPublishGate(
      supabaseMock(MIXED_GRANTS, { ...AUTO_ACCOUNTS, ...MANUAL_ACCOUNTS }),
      { userId: 'user-1', isApiKey: true, keyId: KEY_ID, approvalMode: 'approval' },
      PERSONA_AUTO,
    );
    expect(gate).toEqual({ ok: true, approvalMode: 'yolo' });
  });

  it('holds direct publish for approval under the manual persona', async () => {
    const gate = await resolveDirectPublishGate(
      supabaseMock(MIXED_GRANTS, { ...AUTO_ACCOUNTS, ...MANUAL_ACCOUNTS }),
      { userId: 'user-1', isApiKey: true, keyId: KEY_ID, approvalMode: 'approval' },
      PERSONA_MANUAL,
    );
    expect(gate).toEqual({ ok: true, approvalMode: 'approval' });
  });

  it('denies a persona the key has no publish grant for', async () => {
    const gate = await resolveDirectPublishGate(
      supabaseMock(MANUAL_GRANTS, MANUAL_ACCOUNTS),
      { userId: 'user-1', isApiKey: true, keyId: KEY_ID, approvalMode: 'yolo' },
      PERSONA_AUTO,
    );
    expect(gate).toMatchObject({ ok: false, failure: { status: 403, code: 'missing_scope', personaId: PERSONA_AUTO, scope: 'publish' } });
  });

  it('denies a key with no permission rows', async () => {
    const gate = await resolveDirectPublishGate(
      supabaseMock({}, {}),
      { userId: 'user-1', isApiKey: true, keyId: KEY_ID, approvalMode: 'yolo' },
      PERSONA_AUTO,
    );
    expect(gate).toEqual({ ok: false, failure: { status: 403, error: 'API key has no persona permissions.' } });
  });

  it('accepts only accounts bound to the named persona', async () => {
    const supabase = supabaseMock({}, AUTO_ACCOUNTS);
    await expect(validateDirectPersonaBinding(supabase, 'user-1', PERSONA_AUTO, 'youtube', ['ch-auto'])).resolves.toBeNull();
    await expect(validateDirectPersonaBinding(supabase, 'user-1', PERSONA_AUTO, 'youtube', ['ch-unbound'])).resolves.toMatchObject({
      ok: false,
      failure: { status: 400, field: 'personaId' },
    });
    await expect(validateDirectPersonaBinding(supabase, 'user-1', PERSONA_AUTO, 'youtube', [])).resolves.toMatchObject({
      ok: false,
      failure: { status: 400, field: 'personaId' },
    });
  });
});
