import 'server-only';

import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const RECENT_SIGN_IN_MS = 15 * 60 * 1000;

const ClaimsSchema = z.object({
  sub: z.string(),
  email: z.string().min(1),
  amr: z.array(z.object({ timestamp: z.number() })).min(1).nullable().catch(null),
});

export interface SignInClaims {
  email: string;
  signedInRecently: boolean;
}

export async function readSignInClaims(
  auth: { userId: string; accessToken: string },
  now: Date = new Date(),
): Promise<SignInClaims | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims(auth.accessToken);
  if (error !== null) return null;
  const parsed = ClaimsSchema.safeParse(data?.claims);
  if (!parsed.success || parsed.data.sub !== auth.userId) return null;
  const { email, amr } = parsed.data;
  const newest = amr === null ? null : Math.max(...amr.map((method) => method.timestamp)) * 1000;
  return { email, signedInRecently: newest !== null && now.getTime() - newest <= RECENT_SIGN_IN_MS };
}
