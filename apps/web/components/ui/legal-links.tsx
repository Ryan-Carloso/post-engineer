'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n/provider';
import { SUPPORT_EMAIL } from '@/components/ui/pricing-contact';
import { cn } from '@/lib/utils';

const LINKS = [
  { href: '/docs', labelKey: 'footer.docs' },
  { href: '/help', labelKey: 'footer.help' },
  { href: '/privacy', labelKey: 'footer.privacy' },
  { href: '/terms', labelKey: 'footer.terms' },
] as const;

export function LegalLinks({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cn('flex items-center text-xs text-faint', className)}>
      {LINKS.map((link) => (
        <Link key={link.href} href={link.href} className="hover:text-ink">
          {t(link.labelKey)}
        </Link>
      ))}
      <a href={`mailto:${SUPPORT_EMAIL}`} className="hover:text-ink">
        {t('footer.support')}
      </a>
    </div>
  );
}
