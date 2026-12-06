import type { SupabaseClient } from '@supabase/supabase-js';

import { logger } from '@/lib/logger';

export async function markVideoScriptUsed(
  supabase: SupabaseClient,
  userId: string,
  scriptId: string,
  logSource: string,
): Promise<void> {
  const { error } = await supabase
    .from('video_scripts')
    .update({ status: 'used' })
    .eq('id', scriptId)
    .eq('user_id', userId)
    .eq('status', 'in_production');
  if (error) {
    logger.error(`[${logSource}] script could not be marked used`, error, { userId, scriptId });
  }
}
