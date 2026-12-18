'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { SUPPORT_EMAIL } from '@/components/ui/pricing-contact';

export function LegalLinks() {
  const { t } = useI18n();
  return (
    <>
      <Link href="/privacy" className="hover:text-ink">{t('footer.privacy')}</Link>
      <Link href="/terms" className="hover:text-ink">{t('footer.terms')}</Link>
      <a href={`mailto:${SUPPORT_EMAIL}`} className="hover:text-ink">{t('footer.support')}</a>
    </>
  );
}
