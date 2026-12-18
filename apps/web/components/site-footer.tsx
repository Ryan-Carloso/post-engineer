'use client';

import { useI18n } from '@/lib/i18n/provider';
import { LegalLinks } from '@/components/ui/legal-links';

export default function SiteFooter() {
  const { t } = useI18n();
  return (
    <footer className="w-full border-t border-hairline bg-card px-5 py-6">
      <LegalLinks className="mx-auto max-w-3xl flex-col gap-2 sm:flex-row sm:justify-center sm:gap-6" />
      <p className="mt-2 text-center text-xs text-faint">
        {t('footer.rights', { year: new Date().getFullYear() })}
      </p>
    </footer>
  );
}
