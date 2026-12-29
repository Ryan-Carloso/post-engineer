import { attentionCauseKey, isMutableAttentionCode } from '@/lib/attention-mutes';
import { logger } from '@/lib/logger';
import type { MailDb, PublishFailure } from '@/lib/publisher/owner-mail';
import { isRecord } from '@/lib/publisher/types';

async function readMutedCauseKeys(db: MailDb, userId: string): Promise<ReadonlySet<string>> {
  const muted = new Set<string>();
  try {
    const { data, error } = await db.from('attention_mutes').select('provider, account_id, code').eq('user_id', userId);
    if (error !== null || !Array.isArray(data)) throw new Error('attention mutes lookup failed');
    for (const row of data) {
      if (!isRecord(row)) continue;
      const { provider, account_id: accountId, code } = row;
      if (typeof provider !== 'string' || typeof accountId !== 'string' || !isMutableAttentionCode(code)) continue;
      muted.add(attentionCauseKey({ provider, accountId, code }));
    }
  } catch (error) {
    logger.error('[OWNER_ALERT] attention mutes lookup failed', error, { user_id: userId });
  }
  return muted;
}

export async function unmutedFailures(db: MailDb, userId: string, failures: PublishFailure[]): Promise<PublishFailure[]> {
  if (failures.length === 0) return failures;
  const muted = await readMutedCauseKeys(db, userId);
  return failures.filter(
    ({ provider, accountId, code }) => code === undefined || !muted.has(attentionCauseKey({ provider, accountId, code })),
  );
}

export async function unmutedSuppressedKeys(db: MailDb, userId: string, keys: string[]): Promise<string[]> {
  if (keys.length === 0) return keys;
  const muted = await readMutedCauseKeys(db, userId);
  return keys.filter((key) => !muted.has(key.slice('suppressed:'.length)));
}
