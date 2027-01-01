import { describe, expect, it } from 'vitest';

import { parsePersonaForm, personaFormSchema } from '@/lib/persona-schema';
import { CreatePersonaBodySchema, UpdatePersonaBodySchema } from '@/lib/contracts/personas';
import { PERSONA_NAME_MAX_LENGTH, PERSONA_NAME_MAX_LENGTH_MESSAGE } from '@/lib/contracts/persona-limits';
import { parsePatchBody } from '../patch-body';

const ACCOUNTS = JSON.stringify({ youtube: ['yt-1'] });

function nameOfLength(length: number): string {
  return 'a'.repeat(length);
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function patchRequest(fields: Record<string, string>): Request {
  return new Request('http://localhost/api/persona?personaId=p-1', { method: 'PATCH', body: form(fields) });
}

describe('persona name length — create', () => {
  it('accepts 100 characters and rejects 101', () => {
    const accepted = parsePersonaForm(form({
      name: nameOfLength(PERSONA_NAME_MAX_LENGTH),
      publishingAccounts: ACCOUNTS,
    }), 'create');
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.value.values.name).toHaveLength(PERSONA_NAME_MAX_LENGTH);

    expect(parsePersonaForm(form({
      name: nameOfLength(PERSONA_NAME_MAX_LENGTH + 1),
      publishingAccounts: ACCOUNTS,
    }), 'create')).toEqual({
      ok: false,
      error: PERSONA_NAME_MAX_LENGTH_MESSAGE,
      field: 'name',
    });
  });

  it('measures the trimmed name', () => {
    const paddedAtLimit = `  ${nameOfLength(PERSONA_NAME_MAX_LENGTH)}  `;
    const accepted = parsePersonaForm(form({ name: paddedAtLimit, publishingAccounts: ACCOUNTS }), 'create');
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.value.values.name).toHaveLength(PERSONA_NAME_MAX_LENGTH);

    expect(parsePersonaForm(form({
      name: `  ${nameOfLength(PERSONA_NAME_MAX_LENGTH + 1)}  `,
      publishingAccounts: ACCOUNTS,
    }), 'create')).toEqual({
      ok: false,
      error: PERSONA_NAME_MAX_LENGTH_MESSAGE,
      field: 'name',
    });
  });

  it('exposes the same limit on the client form schema and the shared create contract', () => {
    expect(personaFormSchema.safeParse({ name: nameOfLength(PERSONA_NAME_MAX_LENGTH) }).success).toBe(true);
    expect(personaFormSchema.safeParse({ name: nameOfLength(PERSONA_NAME_MAX_LENGTH + 1) }).success).toBe(false);
    expect(CreatePersonaBodySchema.safeParse({ name: nameOfLength(PERSONA_NAME_MAX_LENGTH) }).success).toBe(true);
    const rejected = CreatePersonaBodySchema.safeParse({ name: nameOfLength(PERSONA_NAME_MAX_LENGTH + 1) });
    expect(rejected.success).toBe(false);
    if (!rejected.success) expect(rejected.error.issues[0]?.message).toBe(PERSONA_NAME_MAX_LENGTH_MESSAGE);
  });
});

describe('persona name length — edit', () => {
  it('accepts 100 characters and rejects 101', async () => {
    const accepted = parsePatchBody(await patchRequest({ name: nameOfLength(PERSONA_NAME_MAX_LENGTH) }).formData());
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.value.name).toHaveLength(PERSONA_NAME_MAX_LENGTH);

    expect(parsePatchBody(await patchRequest({ name: nameOfLength(PERSONA_NAME_MAX_LENGTH + 1) }).formData())).toEqual({
      ok: false,
      error: PERSONA_NAME_MAX_LENGTH_MESSAGE,
      field: 'name',
    });
  });

  it('measures the trimmed name and keeps rejecting over-long names beside other fields', async () => {
    const accepted = parsePatchBody(await patchRequest({
      name: `  ${nameOfLength(PERSONA_NAME_MAX_LENGTH)}  `,
      aiLabel: 'true',
    }).formData());
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.value.name).toBe(nameOfLength(PERSONA_NAME_MAX_LENGTH));

    expect(parsePatchBody(await patchRequest({
      name: `  ${nameOfLength(PERSONA_NAME_MAX_LENGTH + 1)}  `,
      aiLabel: 'true',
    }).formData())).toEqual({
      ok: false,
      error: PERSONA_NAME_MAX_LENGTH_MESSAGE,
      field: 'name',
    });
  });

  it('exposes the same limit on the shared update contract', () => {
    expect(UpdatePersonaBodySchema.safeParse({ name: nameOfLength(PERSONA_NAME_MAX_LENGTH) }).success).toBe(true);
    const rejected = UpdatePersonaBodySchema.safeParse({ name: nameOfLength(PERSONA_NAME_MAX_LENGTH + 1) });
    expect(rejected.success).toBe(false);
    if (!rejected.success) expect(rejected.error.issues[0]?.message).toBe(PERSONA_NAME_MAX_LENGTH_MESSAGE);
  });
});
