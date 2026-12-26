'use server';

import { readAccessWindow, readMonthlyPublishedPosts } from '@/lib/access';
import { betaMonthlyPostLimit } from '@/lib/beta-limits';
import { onUserActivity } from '@/lib/dispatch/user-activity';
import { isSelfHosted } from '@/lib/self-hosted';
import { logger } from '@/lib/logger';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

interface PublishUsage {
  accessUntil: string;
  publishedThisMonth: number;
  monthlyLimit: number | null;
}

export type PublishUsageResult = { success: true; usage: PublishUsage | null } | { success: false; error: string };

export async function readPublishUsage(): Promise<PublishUsageResult> {
  const session = await createSupabaseServerClient();
  const { data, error } = await session.auth.getUser();
  if (error !== null || data.user === null) return { success: true, usage: null };
  const userId = data.user.id;
  void onUserActivity(userId);
  const service = createSupabaseServiceClient();
  try {
    const window = await readAccessWindow(service, userId);
    const publishedThisMonth = await readMonthlyPublishedPosts(service, userId);
    return {
      success: true,
      usage: { ...window, publishedThisMonth, monthlyLimit: isSelfHosted() ? null : betaMonthlyPostLimit() },
    };
  } catch (cause) {
    logger.error('[access] could not read the publish usage', cause, { user_id: userId });
    return { success: false, error: 'publish usage unavailable' };
  }
}
