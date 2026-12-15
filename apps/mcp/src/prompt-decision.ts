import type { PostEngineerClient } from './client.js';
import { listPrompts } from './client-prompts.js';

export interface PromptDecision {
  promptVersionId?: string | undefined;
  noPrompt?: boolean | undefined;
  mode?: 'asap' | 'scheduled' | undefined;
}

export async function promptDecisionFailure(client: PostEngineerClient, decision: PromptDecision): Promise<string | null> {
  const hasPrompt = decision.promptVersionId !== undefined;
  const hasNoPrompt = decision.noPrompt === true;
  let reason: string | null = null;
  if (decision.mode === 'asap' && hasPrompt) {
    reason = 'promptVersionId only applies to scheduled posts; mode asap has no prompt to record';
  } else if (hasPrompt && hasNoPrompt) {
    reason = 'both promptVersionId and noPrompt were given';
  }
  if (reason === null) return null;
  const advice = decision.mode === 'asap' && hasPrompt
    ? 'Remove promptVersionId (mode asap records no prompt), or switch to mode scheduled.'
    : 'Pass promptVersionId (from prompts (action: get)) on its own, or noPrompt: true, or neither.';
  let slugs: string;
  try {
    const prompts = await listPrompts(client);
    slugs = prompts.length > 0 ? prompts.map((prompt) => prompt.slug).join(', ') : 'none listed';
  } catch {
    return `make an explicit prompt decision: ${reason}. ${advice} Run prompts (action: list) to see the available prompts, then prompts (action: get) with the matching slug.`;
  }
  return `make an explicit prompt decision: ${reason}. ${advice} Available prompts: ${slugs}. Call prompts (action: get) with the matching slug for its promptVersionId.`;
}
