import { describe, expect, it } from 'vitest';
import { defaultPersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import { ROLE_DEFINITIONS } from '@/lib/contracts/persona-pipeline-templates';
import type { PipelineNode } from '@/lib/contracts/persona-pipeline';
import { buildMcpInstallSnippet } from '@/lib/mcp-install-prompt';
import { buildSetupRecipe, resolveStepRecipeContext } from '@/lib/setup-recipe';

const PERSONA_ID = '11111111-1111-1111-1111-111111111111';

function nodeById(id: string): PipelineNode {
  const node = defaultPersonaPipelineGraph().nodes.find((candidate) => candidate.id === id);
  if (node === undefined) throw new Error(`no node ${id}`);
  return node;
}

function withConfig(node: PipelineNode, patch: Partial<PipelineNode['config']>): PipelineNode {
  return { ...node, config: { ...node.config, ...patch } };
}

describe('resolveStepRecipeContext precedence', () => {
  it('uses roster instructions, routine and kind by default', () => {
    const ctx = resolveStepRecipeContext(nodeById('generate'), 'default');
    expect(ctx.role).toBe('Generator');
    expect(ctx.instructions).toBe('setupRecipe.roleInstructions.Generator');
    expect(ctx.routine).toEqual({ kind: 'queue' });
    expect(ctx.promptKind).toBe('video');
  });

  it('node config instructions and routine override the roster', () => {
    const node = withConfig(nodeById('generate'), {
      instructions: 'Use the studio camera.',
      routine: { kind: 'daily', at: '08:30', count: 2 },
    });
    const ctx = resolveStepRecipeContext(node, 'default');
    expect(ctx.instructions).toBe('Use the studio camera.');
    expect(ctx.routine).toEqual({ kind: 'daily', at: '08:30', count: 2 });
  });

  it('falls back to queue routine and the role kind map without a template', () => {
    const ctx = resolveStepRecipeContext(nodeById('ideas'), null);
    expect(ctx.instructions).toBeNull();
    expect(ctx.routine).toEqual({ kind: 'queue' });
    expect(ctx.promptKind).toBe('script');
    expect(resolveStepRecipeContext(withConfig(nodeById('ideas'), { botRole: 'Scriptwriter' }), null).promptKind).toBe('script');
    expect(resolveStepRecipeContext(withConfig(nodeById('ideas'), { botRole: 'Unknown Bot' }), null).promptKind).toBe('general');
  });

  it('treats empty-string instructions as omitted and falls back to the roster', () => {
    expect(resolveStepRecipeContext(withConfig(nodeById('ideas'), { instructions: '' }), 'default').instructions)
      .toBe('setupRecipe.roleInstructions.Ideator');
    expect(resolveStepRecipeContext(withConfig(nodeById('ideas'), { instructions: '  ' }), null).instructions).toBeNull();
  });
});

describe('buildSetupRecipe', () => {
  it('builds the step binding with exact tools, queue, kind and snippet', () => {
    const ctx = resolveStepRecipeContext(nodeById('generate'), 'default');
    const recipe = buildSetupRecipe({
      personaId: PERSONA_ID,
      personaName: 'Luna',
      role: ctx.role,
      pipelineSlug: 'default',
      nodeId: 'generate',
      routine: ctx.routine,
      promptKind: ctx.promptKind,
      instructions: ctx.instructions,
      mcpInstallSnippet: buildMcpInstallSnippet('en'),
      locale: 'en',
    });
    expect(recipe).toContain('pipeline_posts_write (action: claim)');
    expect(recipe).toContain('pipeline_posts_write (action: submit)');
    expect(recipe).toContain('pipeline_posts (action: queue)');
    expect(recipe).toContain('pipeline_posts_write (action: enqueue)');
    expect(recipe).toContain('prompts (action: list)');
    expect(recipe).toContain('kind video');
    expect(recipe).toContain('kind general');
    expect(recipe).toContain('community');
    expect(recipe).toContain(PERSONA_ID);
    expect(recipe).toContain('generate');
    expect(recipe).toContain(buildMcpInstallSnippet('en'));
    expect(recipe).toMatchSnapshot();
  });

  it('keeps duplicate persona names unambiguous through personaId', () => {
    const base = {
      personaId: PERSONA_ID,
      personaName: 'Luna',
      role: 'Ideator',
      pipelineSlug: null,
      nodeId: null,
      routine: null,
      promptKind: 'script' as const,
      instructions: ROLE_DEFINITIONS.Ideator.instructions,
      mcpInstallSnippet: buildMcpInstallSnippet('en'),
      locale: 'en' as const,
    };
    const recipe = buildSetupRecipe(base);
    expect(recipe).toContain(`(personaId: ${PERSONA_ID})`);
    expect(recipe).toContain('Luna');
  });

  it('every role recipe names the context reads and its localized job', () => {
    for (const [role, definition] of Object.entries(ROLE_DEFINITIONS)) {
      for (const locale of ['en', 'pt'] as const) {
        const recipe = buildSetupRecipe({
          personaId: PERSONA_ID,
          personaName: 'Luna',
          role,
          pipelineSlug: null,
          nodeId: null,
          routine: null,
          promptKind: definition.suggestedPromptKind,
          instructions: definition.instructions,
          mcpInstallSnippet: buildMcpInstallSnippet(locale),
          locale,
        });
        expect(recipe).toContain('personas (action: get)');
        expect(recipe).toContain('persona_personality (action: get)');
        expect(recipe).toContain(PERSONA_ID);
      }
    }
  });

  it('publisher recipe carries the exact publish_video fields in both locales', () => {
    for (const locale of ['en', 'pt'] as const) {
      const recipe = buildSetupRecipe({
        personaId: PERSONA_ID,
        personaName: 'Luna',
        role: 'Publisher',
        pipelineSlug: 'default',
        nodeId: 'schedule',
        routine: { kind: 'queue' },
        promptKind: 'general',
        instructions: ROLE_DEFINITIONS.Publisher.instructions,
        mcpInstallSnippet: buildMcpInstallSnippet(locale),
        locale,
      });
      expect(recipe).toContain('publish_video');
      expect(recipe).toContain('publish_existing');
      expect(recipe).toContain('mediaKind');
      expect(recipe).toContain('uploadId');
      expect(recipe).toContain('imagePath');
      expect(recipe).toContain('create_upload');
      expect(recipe).toContain('complete_upload');
      expect(recipe).toContain('publish_upload');
      expect(recipe).toContain("mode: 'asap'|'scheduled'");
    }
  });

  it('standalone binding asks for the schedule and the client scheduler', () => {
    const recipe = buildSetupRecipe({
      personaId: PERSONA_ID,
      personaName: 'Luna',
      role: 'Ideator',
      pipelineSlug: null,
      nodeId: null,
      routine: null,
      promptKind: 'script',
      instructions: ROLE_DEFINITIONS.Ideator.instructions,
      mcpInstallSnippet: buildMcpInstallSnippet('en'),
      locale: 'en',
    });
    expect(recipe).toContain('HH:MM');
    expect(recipe).toContain('/schedule');
    expect(recipe).toContain('claude -p');
    expect(recipe).toContain('kind script');
    expect(recipe).toContain('kind general');
    expect(recipe).toMatchSnapshot();
  });

  it('renders a custom daily routine and omits empty instructions', () => {
    const recipe = buildSetupRecipe({
      personaId: PERSONA_ID,
      personaName: 'Luna',
      role: 'Generator',
      pipelineSlug: 'default',
      nodeId: 'generate',
      routine: { kind: 'daily', at: '08:30', count: 2 },
      promptKind: 'video',
      instructions: '  ',
      mcpInstallSnippet: buildMcpInstallSnippet('en'),
      locale: 'en',
    });
    expect(recipe).toContain('daily at 08:30');
    expect(recipe).toContain('(2 at a time)');
    expect(recipe).not.toContain('Instructions:');
  });

  it('snapshot: PT step recipe is fully localized', () => {
    const ctx = resolveStepRecipeContext(nodeById('edit'), 'default');
    const recipe = buildSetupRecipe({
      personaId: PERSONA_ID,
      personaName: 'Luna',
      role: ctx.role,
      pipelineSlug: 'default',
      nodeId: 'edit',
      routine: ctx.routine,
      promptKind: ctx.promptKind,
      instructions: ctx.instructions,
      mcpInstallSnippet: buildMcpInstallSnippet('pt'),
      locale: 'pt',
    });
    expect(recipe).toContain('Revise a mídia gerada');
    expect(recipe).toMatchSnapshot();
  });
});

describe('buildMcpInstallSnippet', () => {
  it('is the exact MCP client config JSON per locale and under 2KB', () => {
    expect(buildMcpInstallSnippet('en')).toBe(
      JSON.stringify(
        { mcpServers: { 'post-engineer': { command: 'npx', args: ['-y', 'post-engineer-mcp@latest'], env: { POST_ENGINEER_API_KEY: '<MY_API_KEY>' } } } },
        null,
        2,
      ),
    );
    expect(buildMcpInstallSnippet('pt')).toContain('<MINHA_API_KEY>');
    expect(buildMcpInstallSnippet('en').length).toBeLessThan(2048);
    expect(buildMcpInstallSnippet('pt').length).toBeLessThan(2048);
    expect(buildMcpInstallSnippet('en')).toMatchSnapshot('en snippet');
    expect(buildMcpInstallSnippet('pt')).toMatchSnapshot('pt snippet');
  });
});
