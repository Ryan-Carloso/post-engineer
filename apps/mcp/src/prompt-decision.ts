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
  if (decision.mode === 'asap') {
    if (hasPrompt && hasNoPrompt) reason = 'both promptVersionId and noPrompt were given';
    else if (hasPrompt) reason = 'promptVersionId only applies to scheduled posts; mode asap requires noPrompt: true';
    else if (!hasNoPrompt) reason = 'neither promptVersionId nor noPrompt was given; mode asap requires noPrompt: true';
  } else if (hasPrompt && hasNoPrompt) {
    reason = 'both promptVersionId and noPrompt were given';
  } else if (!hasPrompt && !hasNoPrompt) {
    reason = 'neither promptVersionId nor noPrompt was given';
  }
  if (reason === null) return null;
  let slugs: string;
  try {
    const prompts = await listPrompts(client);
    slugs = prompts.length > 0 ? prompts.map((prompt) => prompt.slug).join(', ') : 'none listed';
  } catch {
    return `make an explicit prompt decision: ${reason}. Pass exactly one of promptVersionId (from prompts (action: get)) or noPrompt: true. Run prompts (action: list) to see the available prompts, then prompts (action: get) with the matching slug.`;
  }
  return `make an explicit prompt decision: ${reason}. Pass exactly one of promptVersionId (from prompts (action: get)) or noPrompt: true. Available prompts: ${slugs}. Call prompts (action: get) with the matching slug for its promptVersionId.`;
}
