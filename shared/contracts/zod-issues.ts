import type { z } from 'zod';

export function firstIssue(error: z.ZodError, root: string): string {
  const issue = error.issues[0];
  const path = [root, ...(issue?.path ?? []).map(String)].filter((part) => part.length > 0).join('.');
  return `${path}: ${issue?.message ?? 'invalid'}`;
}
