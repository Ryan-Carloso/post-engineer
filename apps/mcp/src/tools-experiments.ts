import { z } from 'zod';
import type { PostEngineerClient } from './client.js';
import { getPromptComparison } from './client-experiments.js';
import { METRICS_WINDOWS } from './limits.js';
import { PERSONA_REF } from './refs.js';
import { handleLibraryCall, type McpToolResponse } from './tools-call.js';

/** What the caller sends: a persona by name or id, resolved to its id before the API is called. */
export const PromptComparisonShape = {
  window: z.enum(METRICS_WINDOWS).optional().describe('Metrics window to compare: 3d, 7d (default) or 28d.'),
  persona: PERSONA_REF.optional().describe('Only count the posts of this persona, by name or id (personas (action: list) shows both). A persona-scoped key can only narrow to one of its own personas.'),
};
export const PromptComparisonSchema = z.object({
  window: PromptComparisonShape.window,
  personaId: z.string().uuid().optional(),
});

export async function handlePromptComparison(
  client: PostEngineerClient,
  args: z.infer<typeof PromptComparisonSchema>,
): Promise<McpToolResponse> {
  return handleLibraryCall(() => getPromptComparison(client, args.window, args.personaId), 'comparing prompts');
}
