import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { WHATSAPP_GROUP_URL } from '@/lib/public-links';
import { ERROR_CODES, errorMessage, formatErrorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import type { Database } from '@/lib/supabase/database.gen';
import { computeAccessStatus } from '@/lib/access-status';
import { betaMonthlyPostLimit, nextUtcMonthStart } from '@/lib/beta-limits';
import { isSelfHosted } from '@/lib/self-hosted';

export interface AccessGateOptions {
  route: string;
  supabase?: SupabaseClient<Database>;
  now?: () => Date;
}

interface AccessWindow {
  accessUntil: string;
}

class AccountGoneError extends Error {}

async function findAccessWindow(supabase: SupabaseClient<Database>, userId: string): Promise<AccessWindow | null> {
  const { data, error } = await supabase.from('user_profiles').select('access_until').eq('id', userId).maybeSingle();
  if (error) throw new Error(`access lookup failed: ${error.message}`);
  return data === null ? null : { accessUntil: data.access_until };
}

async function assertAuthUserExists(supabase: SupabaseClient<Database>, userId: string): Promise<void> {
  const { data, error } = await supabase.auth.admin.getUserById(userId);
  if (error?.status === 404) throw new AccountGoneError('the account of this session was deleted');
  if (error) throw new Error(`auth user lookup failed: ${error.message}`);
  if (!data.user) throw new AccountGoneError('the account of this session was deleted');
}

export async function readAccessWindow(supabase: SupabaseClient<Database>, userId: string): Promise<AccessWindow> {
  const existing = await findAccessWindow(supabase, userId);
  if (existing !== null) return existing;
  await assertAuthUserExists(supabase, userId);
  const { error } = await supabase
    .from('user_profiles')
    .upsert({ id: userId }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw new Error(`access profile upsert failed: ${error.message}`);
  const created = await findAccessWindow(supabase, userId);
  if (created === null) throw new Error('access lookup failed: the new profile is missing');
  return created;
}

export async function readMonthlyPublishedPosts(supabase: SupabaseClient<Database>, userId: string): Promise<number> {
  const { data, error } = await supabase.rpc('monthly_published_posts', { p_user_id: userId });
  if (error) throw new Error(`monthly post count failed: ${error.message}`);
  if (typeof data !== 'number') throw new Error('monthly post count returned no number');
  return data;
}

export async function assertMonthlyPostLimit(
  supabase: SupabaseClient<Database>,
  userId: string,
  route: string,
  limit: number | null,
  now: Date,
  countPosts: () => Promise<number> = () => readMonthlyPublishedPosts(supabase, userId),
): Promise<NextResponse | null> {
  if (limit === null) return null;
  let published: number;
  try {
    published = await countPosts();
  } catch (error) {
    logger.error('[access] could not count the posts of this month; blocking the action', error, { user_id: userId });
    return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }
  if (published < limit) return null;
  return apiErrorResponse(402, formatErrorMessage(ERROR_CODES.MONTHLY_POST_LIMIT_REACHED, { limit }), {
    route,
    code: ERROR_CODES.MONTHLY_POST_LIMIT_REACHED,
    extra: { limit, published, resetsAt: nextUtcMonthStart(now).toISOString() },
  });
}

export async function assertRoomBeforeClaim(
  supabase: SupabaseClient<Database>,
  userId: string,
  scopeKey: string,
  route: string,
): Promise<NextResponse | null> {
  if (isSelfHosted()) return null;
  return assertMonthlyPostLimit(supabase, userId, route, betaMonthlyPostLimit(), new Date(), async () => {
    const { data, error } = await supabase.rpc('monthly_posts_before_claim', { p_user_id: userId, p_scope_key: scopeKey });
    if (error) throw new Error(`post count before the claim failed: ${error.message}`);
    if (typeof data !== 'number') throw new Error('post count before the claim returned no number');
    return data;
  });
}

export async function assertAccessActive(
  userId: string,
  options: AccessGateOptions,
): Promise<NextResponse | null> {
  const supabase = options.supabase ?? createSupabaseServiceClient();
  const now = options.now ?? (() => new Date());
  let window: AccessWindow;
  try {
    window = await readAccessWindow(supabase, userId);
  } catch (error) {
    if (error instanceof AccountGoneError) {
      return apiErrorResponse(401, 'This account no longer exists.', { route: options.route });
    }
    logger.error('[access] could not read the access window; blocking the action', error, { user_id: userId });
    return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: options.route,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }
  if (isSelfHosted()) return null;
  const current = now();
  const status = computeAccessStatus(window, current);
  if (status.active) {
    return assertMonthlyPostLimit(supabase, userId, options.route, betaMonthlyPostLimit(), current);
  }
  return apiErrorResponse(402, errorMessage(ERROR_CODES.BETA_ACCESS_REQUIRED), {
    route: options.route,
    code: ERROR_CODES.BETA_ACCESS_REQUIRED,
    extra: { contactUrl: WHATSAPP_GROUP_URL, accessEndedAt: window.accessUntil },
  });
}
