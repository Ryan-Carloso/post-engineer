import { z } from 'zod';

import { SOCIAL_PROVIDERS } from './providers.js';

export const ACCOUNT_NEEDS_RECONNECT_WARNING_CODE = 'account_needs_reconnect';

export const AccountNeedsReconnectWarningSchema = z.object({
  code: z.literal(ACCOUNT_NEEDS_RECONNECT_WARNING_CODE),
  accounts: z.array(z.object({
    provider: z.enum(SOCIAL_PROVIDERS),
    accountId: z.string().min(1),
  })).min(1),
});


export const NEAR_DUPLICATE_COPY_WARNING_CODE = 'NEAR_DUPLICATE_COPY';
export const NEAR_DUPLICATE_COPY_RECENT_POSTS = 20;
export const NEAR_DUPLICATE_COPY_MIN_SIMILARITY = 0.6;

export const NearDuplicateCopyWarningSchema = z.object({
  code: z.literal(NEAR_DUPLICATE_COPY_WARNING_CODE),
  similarPost: z.object({
    id: z.string().min(1),
    title: z.string().nullable(),
    similarity: z.number().min(0).max(1),
  }),
});
export type NearDuplicateCopyWarning = z.infer<typeof NearDuplicateCopyWarningSchema>;
