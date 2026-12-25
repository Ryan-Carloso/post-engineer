import { logger } from '@/lib/logger';
import { touchSocialAccount } from '@/lib/social-accounts';

export async function touchSocialAccountAfterPublish(
  warning: string,
  ...args: Parameters<typeof touchSocialAccount>
): Promise<void> {
  try {
    await touchSocialAccount(...args);
  } catch (error) {
    logger.warn(warning, { accountId: args[3], error });
  }
}
