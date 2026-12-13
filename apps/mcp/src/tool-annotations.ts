import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';

export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

export const DESTRUCTIVE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

export function titled(annotations: ToolAnnotations, title: string): ToolAnnotations {
  return { ...annotations, title };
}

/**
 * Write tools whose name is already the verb that says it writes, so they carry no `_write` suffix.
 * Every other write tool is named `<noun>_write` and every read tool keeps the bare noun, so the
 * name alone tells a reader whether the call can change the account.
 */
export const VERB_NAMED_WRITE_TOOLS: readonly string[] = ['publish_video'];

/** Whether a tool name announces a write on its own, by suffix or by being one of the verbs above. */
export function writesByName(name: string): boolean {
  return name.endsWith('_write') || VERB_NAMED_WRITE_TOOLS.includes(name);
}
