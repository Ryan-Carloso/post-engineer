'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { whatsappUrl } from '@/lib/public-links';
import { WhatsAppIcon } from '@/lib/ui';

export default function WhatsAppFloatingButton(): ReactNode {
  const { t } = useI18n();
  const href = whatsappUrl(t('pricing.whatsappHelp'));
  return (
    <a
      data-whatsapp-float=""
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label="WhatsApp"
      className="fixed right-4 bottom-4 z-40 flex size-12 items-center justify-center rounded-full bg-whatsapp text-on-ink shadow-lg transition-transform hover:scale-105 hover:bg-whatsapp-hover focus-visible:ring-4 focus-visible:ring-whatsapp/30 focus-visible:outline-none md:right-6 md:bottom-6"
    >
      <WhatsAppIcon className="size-6" />
    </a>
  );
}
