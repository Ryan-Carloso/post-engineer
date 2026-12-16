import { HttpStatusError } from '@/lib/errors';
import type { useI18n } from '@/lib/i18n/provider';

export function deleteSlotErrorCopy(
  error: unknown,
  t: ReturnType<typeof useI18n>['t'],
): { headline: string; detail: string | null } {
  const status = error instanceof HttpStatusError ? error.status : null;
  let headline = t('posts.deleteError');
  if (status === 404) headline = t('posts.deleteErrorNotFound');
  if (status === 409) headline = t('posts.deleteErrorConflict');
  const detail = status === 409 && error instanceof Error && error.message !== '' ? error.message : null;
  return { headline, detail };
}
