import { describe, expect, it } from 'vitest';
import { CreatePersonaBodySchema, UpdatePersonaBodySchema } from '../contracts/personas.js';
import { CreatePersonaSchema, UpdatePersonaSchema } from '../tools.js';
import { CreatePersonaRemoteSchema } from '../remote-shapes.js';
import { byAction } from '../action-tool.js';
import { CreatePersonaShape } from '../persona-create.js';

const validCreateTool = {
  name: 'Ava',
  isRealPerson: false,
  accounts: { youtube: ['acct-1'] },
};

const validCreateContract = { name: 'Ava', isRealPerson: 'false' };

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
      expect(Object.keys(parsed.data).sort()).toEqual(['accounts', 'isRealPerson', 'name']);
    }
  });

  it('both sides accept an optional pipelineTemplate and reject an unknown slug', () => {
    for (const slug of ['default'] as const) {
      expect(CreatePersonaSchema.safeParse({ ...validCreateTool, pipelineTemplate: slug }).success).toBe(true);
      expect(CreatePersonaBodySchema.safeParse({ ...validCreateContract, pipelineTemplate: slug }).success).toBe(true);
      expect(CreatePersonaRemoteSchema.safeParse({ ...validCreateTool, accounts: undefined, pipelineTemplate: slug }).success).toBe(false);
      const remote = CreatePersonaRemoteSchema.safeParse({ name: 'Ava', isRealPerson: false, accounts: { youtube: ['a'] }, pipelineTemplate: slug });
      expect(remote.success).toBe(true);
      if (remote.success) expect(remote.data.pipelineTemplate).toBe(slug);
    }
    for (const unknown of ['bogus', 'auto', 'review-first']) {
      expect(CreatePersonaSchema.safeParse({ ...validCreateTool, pipelineTemplate: unknown }).success).toBe(false);
    }
    expect(CreatePersonaBodySchema.safeParse({ ...validCreateContract, pipelineTemplate: 'bogus' }).success).toBe(false);
    expect(CreatePersonaSchema.safeParse(validCreateTool).success).toBe(true);
  });

  it('the CreatePersonaShape pipelineTemplate field carries a description', () => {
    expect(CreatePersonaSchema.shape.pipelineTemplate.description).toBeTruthy();
    expect(CreatePersonaSchema.shape.pipelineTemplate.description?.toLowerCase()).toContain('pipeline');
  });

  it('the action handler refuses unknown keys naming tool, action and field, and passes pipelineTemplate through', async () => {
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

    const refused = await dispatch({ action: 'create', name: 'Ava', isRealPerson: false, accounts: { youtube: ['a'] }, bogusField: 1 });
    const refusedText = JSON.stringify(refused);
    expect(refusedText).toContain('personas_write');
    expect(refusedText).toContain('create');
    expect(refusedText).toContain('bogusField');
    expect(seen).toEqual([]);

    const accepted = await dispatch({ action: 'create', name: 'Ava', isRealPerson: false, accounts: { youtube: ['a'] }, pipelineTemplate: 'default' });
    expect(JSON.stringify(accepted)).toContain('ok');
    expect(seen[0]).toMatchObject({ pipelineTemplate: 'default' });
  });

  it('both sides require the real-person flag on create', () => {
    const { isRealPerson: omittedTool, ...toolWithout } = validCreateTool;
    const { isRealPerson: omittedContract, ...contractWithout } = validCreateContract;
    expect([omittedTool, omittedContract]).toEqual([false, 'false']);
    expect(CreatePersonaSchema.safeParse(toolWithout).success).toBe(false);
    expect(CreatePersonaBodySchema.safeParse(contractWithout).success).toBe(false);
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
});
