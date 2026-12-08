import type { SupabaseClient } from '@supabase/supabase-js';
import { attachApiErrorProperties } from './api-error-reporting';
import { logger } from './logger';

export async function attachCreationTotal(
  response: object,
  supabase: SupabaseClient,
  table: 'personas' | 'scheduled_posts',
  property: 'personas_total' | 'posts_total',
  userId: string,
  batchSize?: number,
): Promise<void> {
  try {
    const { count, error } = await supabase
      .from(table)
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);
    if (error !== null && error !== undefined) {
      logger.error('[creation-totals] count failed', error);
      return;
    }
    if (typeof count !== 'number') return;
    attachApiErrorProperties(response, {
      [property]: count,
      $set: { [property]: count },
      ...(batchSize === undefined ? {} : { posts_batch_size: batchSize }),
    });
  } catch (error) {
    logger.error('[creation-totals] count failed', error);
  }
}
