import type { SupabaseClient } from '@supabase/supabase-js';

import { logger } from '@/lib/logger';
import { VIDEO_SCRIPT_IN_PRODUCTION } from '@/lib/contracts/video-script-lifecycle';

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
    .eq('status', VIDEO_SCRIPT_IN_PRODUCTION);
  if (error) {
    logger.error(`[${logSource}] script could not be marked used`, error, { user_id: userId, scriptId });
  }
}
