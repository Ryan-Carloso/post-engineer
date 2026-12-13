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

export const READ_ONLY_LOCAL: ToolAnnotations = { ...READ_ONLY, openWorldHint: false };

export const DESTRUCTIVE_IDEMPOTENT: ToolAnnotations = { ...DESTRUCTIVE, idempotentHint: true };

export const DESTRUCTIVE_LOCAL: ToolAnnotations = { ...DESTRUCTIVE, openWorldHint: false };

export const DESTRUCTIVE_LOCAL_IDEMPOTENT: ToolAnnotations = { ...DESTRUCTIVE, idempotentHint: true, openWorldHint: false };

export function titled(annotations: ToolAnnotations, title: string): ToolAnnotations {
  return { ...annotations, title };
}

export const VERB_NAMED_WRITE_TOOLS: readonly string[] = ['publish_video'];

export function writesByName(name: string): boolean {
  return name.endsWith('_write') || VERB_NAMED_WRITE_TOOLS.includes(name);
}
