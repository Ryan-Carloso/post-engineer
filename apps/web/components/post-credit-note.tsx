'use client';

import { FieldHint } from '@/components/ui/form-field';
import { betaPostCredit } from '@/lib/beta-limits';
import { useI18n } from '@/lib/i18n/provider';
import { useSelfHosted } from '@/lib/oauth-configured-context';

export function PostCreditNote() {
  const { t } = useI18n();
  const selfHosted = useSelfHosted();
  const credit = betaPostCredit();
  if (selfHosted || credit === null) return null;
  return (
    <div data-testid="post-credit-note">
      <FieldHint>{t('composer.betaCreditNote', { credit })}</FieldHint>
    </div>
  );
}
