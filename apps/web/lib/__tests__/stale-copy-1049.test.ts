import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { enDictionary, ptDictionary } from '@/lib/i18n';
import { LANDING_FAQ_ENTRIES } from '@/app/landing/faq-entries';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);

function readRepoFile(relative: string): string {
  return readFileSync(join(root, relative), 'utf8');
}

const STALE_PHRASES: ReadonlyArray<{ file: string; phrases: readonly string[] }> = [
  {
    file: 'apps/web/lib/i18n/locales/en/home.ts',
    phrases: [
      'In approval mode',
      'whatever the agent prepares waits for you',
      'human approves before anything schedules',
    ],
  },
  {
    file: 'apps/web/lib/i18n/locales/pt/home.ts',
    phrases: ['No modo de aprovação, o que o agente prepara', 'um humano aprova antes de agendar'],
  },
  {
    file: 'apps/web/lib/i18n/locales/en/onboarding.ts',
    phrases: [
      'With approval on for the key',
      'nothing publishes until you approve',
    ],
  },
  {
    file: 'apps/web/lib/i18n/locales/pt/onboarding.ts',
    phrases: ['Com aprovação ligada na chave'],
  },
  {
    file: 'apps/web/lib/i18n/locales/en/api-keys.ts',
    phrases: ['whether publishing needs your approval', 'personas and approval mode'],
  },
  {
    file: 'apps/web/lib/i18n/locales/pt/api-keys.ts',
    phrases: ['se publicar precisa da sua aprovação', 'Edite as personas e o modo de aprovação'],
  },
  {
    file: 'apps/web/lib/i18n/locales/en/approval-review.ts',
    phrases: ['created with an API key in approval mode'],
  },
  {
    file: 'apps/web/lib/i18n/locales/pt/approval-review.ts',
    phrases: ['criados por chave de API em modo de aprovação'],
  },
  {
    file: 'apps/web/lib/mcp-install-prompt.ts',
    phrases: [
      'personas (action: create)',
      'personas (action: update)',
      'prompts (action: create)',
      'schedules (action: cancel)',
      'the default template when none is saved, with the queue',
    ],
  },
  {
    file: 'apps/mcp/README.md',
    phrases: [
      'personas (action: create)',
      'personas (action: update)',
      'prompts (action: create)',
      'scripts (action: create)',
    ],
  },
];

describe('issue 1049 stale copy is gone', () => {
  for (const entry of STALE_PHRASES) {
    it(`${entry.file} contains no stale approval-mode or stale action wording`, () => {
      const text = readRepoFile(entry.file);
      for (const phrase of entry.phrases) {
        expect(text, `${entry.file} must not contain: ${phrase}`).not.toContain(phrase);
      }
    });
  }

  it('setupRecipe keys exist with EN/PT parity, including every role instruction', () => {
    const enKeys = Object.keys(enDictionary.personaPipeline).filter((key) => key.startsWith('setupRecipe'));
    const ptKeys = Object.keys(ptDictionary.personaPipeline).filter((key) => key.startsWith('setupRecipe'));
    expect(enKeys.length).toBeGreaterThan(20);
    expect([...ptKeys].sort()).toEqual([...enKeys].sort());
    for (const role of ['Ideator', 'Generator', 'Editor', 'Publisher']) {
      const key = `setupRecipeRoleInstructions${role}` as keyof (typeof enDictionary.personaPipeline);
      expect(enDictionary.personaPipeline[key]).toBeTruthy();
      expect(ptDictionary.personaPipeline[key]).toBeTruthy();
    }
    expect(enDictionary.personaPipeline.setupRecipeGateOwnerOnly).not.toContain('PIPELINE_GATE_OWNER_ONLY');
  });

  it('landing FAQ carries the pipeline entry in EN and PT', () => {
    expect(enDictionary.landing.faqPipelineQ).toBeTruthy();
    expect(enDictionary.landing.faqPipelineA).toContain('pipeline');
    expect(ptDictionary.landing.faqPipelineQ).toBeTruthy();
    expect(ptDictionary.landing.faqPipelineA).toContain('pipeline');
    expect(LANDING_FAQ_ENTRIES).toHaveLength(7);
    expect(LANDING_FAQ_ENTRIES[6]).toEqual({ question: 'faqPipelineQ', answer: 'faqPipelineA' });
  });

  it('AGENTS.md carries the exact new sentences and not the old one', () => {
    const agents = readRepoFile('AGENTS.md');
    expect(agents).toContain(
      'new personas are created with a saved template pipeline; a persona with no saved graph publishes freely until saved',
    );
    expect(agents).not.toContain('; a persona with no saved graph publishes freely.');
    expect(agents).toContain('legacyPromptKind');
    expect(agents).toContain('legacyPipelineTemplate');
    expect(agents).toContain('2026-12-15');
  });
});
