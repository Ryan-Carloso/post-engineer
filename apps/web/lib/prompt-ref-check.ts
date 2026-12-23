import { findOfficialSkill } from '@/lib/contracts/official-skills';
import { parsePromptRef } from '@/lib/contracts/prompt-ref';

export interface PromptRefProblem {
  message: string;
}

export function checkOfficialPromptRef(promptRef: string): PromptRefProblem | null {
  const parsed = parsePromptRef(promptRef);
  if (parsed === null || parsed.kind !== 'official' || parsed.slug === null || parsed.hash === null) return null;
  const record = findOfficialSkill(parsed.slug);
  if (record === undefined) {
    return {
      message: `Unknown official skill "${parsed.slug}": call skills (action: list) for the bundled official skills and their promptRefs.`,
    };
  }
  if (record.hash !== parsed.hash) {
    return {
      message: `promptRef hash does not match the bundled official skill "${parsed.slug}": expected sha256:${record.hash}.`,
    };
  }
  return null;
}

export function legacyPromptVersionId(promptRef: string | undefined): string | null {
  if (promptRef === undefined) return null;
  const parsed = parsePromptRef(promptRef);
  return parsed?.kind === 'legacy' ? parsed.legacyVersionId : null;
}
