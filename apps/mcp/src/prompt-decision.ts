import { readLocalSkillFile } from './skill-files.js';
import { officialSkills } from './official-skills.js';
import { parsePromptRef } from './contracts/prompt-ref.js';

export type McpTransportKind = 'stdio' | 'http';

export interface PromptDecision {
  promptVersionId?: string | undefined;
  promptRef?: string | undefined;
  noPrompt?: boolean | undefined;
  mode?: 'asap' | 'scheduled' | undefined;
}

interface ResolvedPromptInput {
  promptVersionId?: string | undefined;
  promptRef?: string | undefined;
  noPrompt?: boolean | undefined;
  mode?: 'asap' | 'scheduled' | undefined;
}

type SkillPathOutcome =
  | { kind: 'ok'; resolved: ResolvedPromptInput }
  | { kind: 'error'; message: string };

function officialPromptRefFailure(promptRef: string | undefined): string | null {
  if (promptRef === undefined) return null;
  const parsed = parsePromptRef(promptRef);
  if (parsed?.kind !== 'official' || parsed.slug === null || parsed.hash === null) return null;
  const skill = officialSkills().find((candidate) => candidate.slug === parsed.slug);
  if (skill === undefined) {
    return `unknown official skill "${parsed.slug}": call skills (action: list) for the bundled official skills and their promptRefs.`;
  }
  if (skill.hash !== parsed.hash) {
    return `promptRef hash does not match the bundled official skill "${parsed.slug}" (expected sha256:${skill.hash}).`;
  }
  return null;
}

export function resolveSkillPath(
  args: { skillPath?: string | undefined; promptRef?: string | undefined; promptVersionId?: string | undefined; noPrompt?: boolean | undefined; mode?: 'asap' | 'scheduled' | undefined },
  remote: boolean,
): SkillPathOutcome {
  if (args.skillPath === undefined) {
    const officialFailure = officialPromptRefFailure(args.promptRef);
    if (officialFailure !== null) return { kind: 'error', message: officialFailure };
    return {
      kind: 'ok',
      resolved: { promptVersionId: args.promptVersionId, promptRef: args.promptRef, noPrompt: args.noPrompt, mode: args.mode },
    };
  }
  if (remote) {
    return { kind: 'error', message: 'skillPath is only available on the local stdio server; pass promptRef instead.' };
  }
  if (args.promptRef !== undefined || args.promptVersionId !== undefined) {
    return { kind: 'error', message: 'skillPath cannot be combined with promptRef or promptVersionId; send only skillPath.' };
  }
  try {
    const info = readLocalSkillFile(args.skillPath);
    const official = officialSkills().find((skill) => skill.slug === info.slug && skill.hash === info.hash);
    return {
      kind: 'ok',
      resolved: { promptVersionId: undefined, promptRef: official?.promptRef ?? info.promptRef, noPrompt: args.noPrompt, mode: args.mode },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: 'error', message: `skillPath could not be read: ${message}` };
  }
}

export function promptDecisionFailure(decision: PromptDecision): string | null {
  const refCount = Number(decision.promptVersionId !== undefined) + Number(decision.promptRef !== undefined);
  const hasPrompt = refCount > 0;
  const hasNoPrompt = decision.noPrompt === true;
  let reason: string | null = null;
  if (decision.mode === 'asap' && hasPrompt) {
    reason = 'prompt attribution only applies to scheduled posts; mode asap has no slot to measure';
  } else if (refCount > 1) {
    reason = 'both promptVersionId and promptRef were given; pass one attribution only';
  } else if (hasPrompt && hasNoPrompt) {
    reason = 'both a prompt attribution and noPrompt were given';
  }
  if (reason === null) return null;
  const advice = decision.mode === 'asap' && hasPrompt
    ? 'Remove the prompt attribution (mode asap records no prompt), or switch to mode scheduled.'
    : 'Pass promptRef from the skill metadata (official or local), or noPrompt: true, or neither. On the local stdio server you can pass skillPath to hash a local skill directory at use time.';
  return `make an explicit prompt decision: ${reason}. ${advice}`;
}
