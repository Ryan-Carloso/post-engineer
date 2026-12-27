import { z } from 'zod';

export const DeleteAccountBodySchema = z
  .object({
    email: z.string().trim().min(1).max(320),
    leaveScheduledOnNetworks: z.boolean(),
  })
  .strict();

export type DeleteAccountBody = z.infer<typeof DeleteAccountBodySchema>;

export function sameEmail(typed: string, expected: string): boolean {
  const normalized = expected.trim().toLowerCase();
  return normalized !== '' && typed.trim().toLowerCase() === normalized;
}
