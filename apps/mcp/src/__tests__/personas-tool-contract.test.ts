import { describe, expect, it } from 'vitest';
import { CreatePersonaBodySchema, UpdatePersonaBodySchema } from '../contracts/personas.js';
import { PERSONA_NAME_MAX_LENGTH, PERSONA_NAME_MAX_LENGTH_MESSAGE } from '../contracts/persona-limits.js';
import { CreatePersonaSchema, UpdatePersonaSchema } from '../tools.js';
import { byAction } from '../action-tool.js';
import { CreatePersonaShape } from '../persona-create.js';

const nameAtLimit = 'a'.repeat(PERSONA_NAME_MAX_LENGTH);
const nameOverLimit = 'a'.repeat(PERSONA_NAME_MAX_LENGTH + 1);

const validCreateTool = {
  name: 'Ava',
  accounts: { youtube: ['acct-1'] },
};

const validCreateContract = { name: 'Ava' };

describe('personas · create: tool vs contract', () => {
  it('both sides accept a name and reject a blank one', () => {
    expect(CreatePersonaSchema.safeParse(validCreateTool).success).toBe(true);
    expect(CreatePersonaBodySchema.safeParse(validCreateContract).success).toBe(true);
    expect(CreatePersonaSchema.safeParse({ ...validCreateTool, name: '' }).success).toBe(false);
    expect(CreatePersonaBodySchema.safeParse({ ...validCreateContract, name: '  ' }).success).toBe(false);
  });

  it('the tool strips generation-era fields instead of forwarding them', () => {
    const parsed = CreatePersonaSchema.safeParse({ ...validCreateTool, voiceId: 'v', niche: 'x', videoAspect: '9:16' });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(Object.keys(parsed.data).sort()).toEqual(['accounts', 'name']);
    }
  });

  it('both sides accept a 100-character name and reject 101 with the shared message', () => {
    expect(CreatePersonaSchema.safeParse({ ...validCreateTool, name: nameAtLimit }).success).toBe(true);
    expect(CreatePersonaBodySchema.safeParse({ name: nameAtLimit }).success).toBe(true);

    const tool = CreatePersonaSchema.safeParse({ ...validCreateTool, name: nameOverLimit });
    expect(tool.success).toBe(false);
    if (!tool.success) expect(tool.error.issues[0]?.message).toBe(PERSONA_NAME_MAX_LENGTH_MESSAGE);
    const contract = CreatePersonaBodySchema.safeParse({ name: nameOverLimit });
    expect(contract.success).toBe(false);
    if (!contract.success) expect(contract.error.issues[0]?.message).toBe(PERSONA_NAME_MAX_LENGTH_MESSAGE);
  });

  it('drops the removed pipelineTemplate field instead of forwarding it', () => {
    const body = CreatePersonaBodySchema.safeParse({ ...validCreateContract, pipelineTemplate: 'default' });
    expect(body.success).toBe(true);
    if (body.success) expect(body.data).not.toHaveProperty('pipelineTemplate');
    const tool = CreatePersonaSchema.safeParse({ ...validCreateTool, pipelineTemplate: 'default' });
    expect(tool.success).toBe(true);
    if (tool.success) expect(tool.data).not.toHaveProperty('pipelineTemplate');
  });

  it('the action handler refuses unknown keys naming tool, action and field, and accepts a valid create', async () => {
    const seen: unknown[] = [];
    const dispatch = byAction(
      {
        create: async (args: unknown) => {
          seen.push(args);
          return { content: [{ type: 'text' as const, text: 'ok' }] };
        },
      } as never,
      { create: CreatePersonaShape },
      'personas_write',
    ) as (args: Record<string, unknown>) => Promise<unknown>;

    const refused = await dispatch({ action: 'create', name: 'Ava', accounts: { youtube: ['a'] }, bogusField: 1 });
    const refusedText = JSON.stringify(refused);
    expect(refusedText).toContain('personas_write');
    expect(refusedText).toContain('create');
    expect(refusedText).toContain('bogusField');
    expect(seen).toEqual([]);

    const accepted = await dispatch({ action: 'create', name: 'Ava', accounts: { youtube: ['a'] } });
    expect(JSON.stringify(accepted)).toContain('ok');
    expect(seen[0]).toMatchObject({ name: 'Ava', accounts: { youtube: ['a'] } });
  });


  it('the tool takes a local avatarPath that the contract carries as a multipart photo (deliberate)', () => {
    expect(CreatePersonaSchema.safeParse({ ...validCreateTool, avatarPath: '/tmp/a.jpg' }).success).toBe(true);
    expect(CreatePersonaSchema.safeParse({ ...validCreateTool, avatarPath: '' }).success).toBe(false);
  });
});

describe('personas · update: tool vs contract', () => {
  it('the contract rejects an empty update while the tool accepts a personaId-only call (deliberate)', () => {
    expect(UpdatePersonaSchema.safeParse({ personaId: 'p1' }).success).toBe(true);
    expect(UpdatePersonaBodySchema.safeParse({}).success).toBe(false);
  });

  it('both sides accept a rename and reject a blank name', () => {
    expect(UpdatePersonaSchema.safeParse({ personaId: 'p1', name: 'Eve' }).success).toBe(true);
    expect(UpdatePersonaBodySchema.safeParse({ name: 'Eve' }).success).toBe(true);
    expect(UpdatePersonaSchema.safeParse({ personaId: 'p1', name: '' }).success).toBe(false);
  });

  it('both sides accept a 100-character name and reject 101 with the shared message', () => {
    expect(UpdatePersonaSchema.safeParse({ personaId: 'p1', name: nameAtLimit }).success).toBe(true);
    expect(UpdatePersonaBodySchema.safeParse({ name: nameAtLimit }).success).toBe(true);

    const tool = UpdatePersonaSchema.safeParse({ personaId: 'p1', name: nameOverLimit });
    expect(tool.success).toBe(false);
    if (!tool.success) expect(tool.error.issues[0]?.message).toBe(PERSONA_NAME_MAX_LENGTH_MESSAGE);
    const contract = UpdatePersonaBodySchema.safeParse({ name: nameOverLimit });
    expect(contract.success).toBe(false);
    if (!contract.success) expect(contract.error.issues[0]?.message).toBe(PERSONA_NAME_MAX_LENGTH_MESSAGE);
  });
});
