import { describe, expect, it } from 'vitest';
import { parsePersonaForm } from '@/lib/persona-schema';
import { parsePatchBody } from '../patch-body';
import { applyPersonaPatchFields } from '../patch-updates';
import { refuseMachineRealPersonDowngrade } from '../real-person-guard';

const ACCOUNTS = JSON.stringify({ youtube: ['yt-1'] });

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function patchRequest(fields: Record<string, string>): Request {
  return new Request('http://localhost/api/persona?personaId=p-1', { method: 'PATCH', body: form(fields) });
}

describe('persona create isRealPerson', () => {
  it.each([
    ['true', true],
    ['false', false],
  ])('parses isRealPerson=%s', (raw, stored) => {
    const parsed = parsePersonaForm(form({ name: 'Ana', isRealPerson: raw, publishingAccounts: ACCOUNTS }), 'create');
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.value.values.isRealPerson).toBe(stored);
  });

  it('refuses a create that does not say whether the persona is a real person', () => {
    expect(parsePersonaForm(form({ name: 'Ana', publishingAccounts: ACCOUNTS }), 'create')).toEqual({
      ok: false,
      error: 'isRealPerson is required: true or false.',
      field: 'isRealPerson',
    });
  });

  it('refuses a value that is not true or false', () => {
    expect(parsePersonaForm(form({ name: 'Ana', isRealPerson: 'maybe', publishingAccounts: ACCOUNTS }), 'create')).toEqual({
      ok: false,
      error: 'Invalid isRealPerson: maybe. Use true or false.',
      field: 'isRealPerson',
    });
  });
});

describe('persona PATCH isRealPerson', () => {
  it.each([
    ['true', true],
    ['false', false],
  ])('writes is_real_person=%s', async (raw, stored) => {
    const parsed = await parsePatchBody(patchRequest({ isRealPerson: raw }));
    if (!parsed.ok) throw new Error(parsed.error);
    const updates: Record<string, unknown> = {};
    applyPersonaPatchFields(parsed.value, updates, {});
    expect(updates).toEqual({ is_real_person: stored });
  });

  it('leaves is_real_person alone when the PATCH omits it', async () => {
    const parsed = await parsePatchBody(patchRequest({ name: 'Ana' }));
    if (!parsed.ok) throw new Error(parsed.error);
    const updates: Record<string, unknown> = {};
    applyPersonaPatchFields(parsed.value, updates, {});
    expect(updates).not.toHaveProperty('is_real_person');
  });

  it('refuses a value that is not true or false', async () => {
    const parsed = await parsePatchBody(patchRequest({ isRealPerson: 'yes' }));
    expect(parsed).toMatchObject({ ok: false, error: 'Invalid isRealPerson: yes. Use true or false.' });
  });
});

describe('refuseMachineRealPersonDowngrade', () => {
  const route = 'PATCH /api/persona';

  it('refuses an API key or OAuth app that turns a real person into a fictional persona', async () => {
    for (const auth of [{ isApiKey: true }, { isOAuth: true }]) {
      const refused = refuseMachineRealPersonDowngrade(auth, false, true, route);
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({ code: 'REAL_PERSON_OWNER_ONLY', field: 'isRealPerson' });
    }
  });

  it('lets the owner turn it off and lets anyone turn it on or repeat the stored value', () => {
    expect(refuseMachineRealPersonDowngrade({}, false, true, route)).toBeNull();
    expect(refuseMachineRealPersonDowngrade({ isApiKey: true }, true, false, route)).toBeNull();
    expect(refuseMachineRealPersonDowngrade({ isApiKey: true }, false, false, route)).toBeNull();
    expect(refuseMachineRealPersonDowngrade({ isApiKey: true }, null, true, route)).toBeNull();
  });
});
