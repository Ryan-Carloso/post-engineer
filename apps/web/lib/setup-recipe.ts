import {
  PIPELINE_TEMPLATES,
  promptKindForBotRole,
  type PipelineRosterEntry,
  type PipelineTemplate,
} from '@/lib/contracts/persona-pipeline-templates';
import type { PipelineNode, PipelineRoutine } from '@/lib/contracts/persona-pipeline';
import type { PromptKind } from '@/lib/contracts/prompts';
import { personaPipelineStrings as personaPipelineStringsEn } from '@/lib/i18n/locales/en/persona-pipeline';
import { personaPipelineStrings as personaPipelineStringsPt } from '@/lib/i18n/locales/pt/persona-pipeline';
import type { Locale } from '@/lib/i18n/types';

export interface StepRecipeContext {
  role: string;
  instructions: string | null;
  routine: PipelineRoutine;
  promptKind: PromptKind;
}

export interface SetupRecipeInput {
  personaId: string;
  personaName: string;
  role: string;
  pipelineSlug: string | null;
  nodeId: string | null;
  routine: PipelineRoutine | null;
  promptKind: PromptKind;
  instructions: string | null;
  mcpInstallSnippet: string;
  locale: Locale;
}

type RecipeStrings = { [Key in keyof (typeof personaPipelineStringsEn)['personaPipeline']]: string };

function stringsFor(locale: Locale): RecipeStrings {
  return locale === 'en' ? personaPipelineStringsEn.personaPipeline : personaPipelineStringsPt.personaPipeline;
}

function fill(template: string, values: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    out = out.split(`{${key}}`).join(value);
  }
  return out;
}

function localizedInstructions(instructions: string | null, strings: Record<string, string | undefined>): string | null {
  if (instructions === null) return null;
  const trimmed = instructions.trim();
  if (trimmed === '') return null;
  if (trimmed.startsWith('setupRecipe.roleInstructions.')) {
    const role = trimmed.slice('setupRecipe.roleInstructions.'.length);
    const localized = strings[`setupRecipeRoleInstructions${role}`];
    if (localized !== undefined) return localized;
  }
  return instructions;
}

function routineText(routine: PipelineRoutine, strings: RecipeStrings): string {
  if (routine.kind === 'queue') return strings.setupRecipeRoutineQueue;
  const base = fill(strings.setupRecipeRoutineDaily, { at: routine.at });
  if (routine.count === undefined) return base;
  return base + fill(strings.setupRecipeRoutineDailyCount, { count: String(routine.count) });
}

export function resolveStepRecipeContext(
  node: PipelineNode,
  templateSlug: string | null,
): StepRecipeContext {
  const template: PipelineTemplate | undefined =
    templateSlug === null
      ? undefined
      : (PIPELINE_TEMPLATES as Partial<Record<string, PipelineTemplate>>)[templateSlug];
  const roster: PipelineRosterEntry | undefined = template?.roles.find((entry) => entry.nodeId === node.id);

  const configured = node.config.instructions;
  let instructions: string | null = null;
  if (configured !== undefined && configured.trim() !== '') instructions = configured;
  else if (roster !== undefined) instructions = roster.instructions;
  const routine = node.config.routine ?? roster?.routine ?? { kind: 'queue' as const };
  const promptKind = roster?.suggestedPromptKind ?? promptKindForBotRole(node.config.botRole);
  return { role: node.config.botRole, instructions, routine, promptKind };
}

export function buildSetupRecipe(input: SetupRecipeInput): string {
  const strings = stringsFor(input.locale);
  const instructions = localizedInstructions(input.instructions, strings);
  const standalone = input.pipelineSlug === null && input.nodeId === null;
  const lines: string[] = [];

  const nodeId = input.nodeId;
  lines.push(
    standalone || nodeId === null
      ? fill(strings.setupRecipeStandaloneHeading, { role: input.role })
      : fill(strings.setupRecipeStepHeading, {
        nodeId,
        role: input.role,
      }),
  );
  lines.push(
    fill(strings.setupRecipePersonaLine, {
      personaName: input.personaName,
      personaId: input.personaId,
    }),
  );
  lines.push(fill(strings.setupRecipeContextLine, { personaId: input.personaId }));

  if (!standalone && nodeId !== null && input.pipelineSlug !== null) {
    lines.push(
      fill(strings.setupRecipePipelineLine, {
        pipelineSlug: input.pipelineSlug,
        nodeId,
      }),
    );
    if (input.routine !== null) {
      lines.push(
        fill(strings.setupRecipeRoutineLine, {
          routine: routineText(input.routine, strings),
        }),
      );
    }
    if (instructions !== null) {
      lines.push(fill(strings.setupRecipeInstructionsLine, { instructions }));
    }
    lines.push(fill(strings.setupRecipeStepToolsLine, { nodeId }));
  } else {
    if (instructions !== null) {
      lines.push(
        fill(strings.setupRecipeStandaloneJobLine, {
          role: input.role,
          instructions,
        }),
      );
    }
    lines.push(strings.setupRecipeAskScheduleLine);
  }

  lines.push(fill(strings.setupRecipePromptsLine, { kind: input.promptKind }));
  lines.push(strings.setupRecipeGateLine);
  lines.push('', strings.setupRecipeMcpHeading, input.mcpInstallSnippet);
  return lines.join('\n');
}
