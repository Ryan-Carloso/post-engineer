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
      className="fixed right-6 bottom-28 z-40 flex size-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-[0_12px_32px_rgba(37,211,102,0.4)] transition-transform hover:scale-105 hover:bg-[#20bd5b] focus-visible:ring-4 focus-visible:ring-[#25D366]/30 focus-visible:outline-none sm:right-8 sm:bottom-32 md:right-10 md:bottom-10 md:size-16"
    >
      <WhatsAppIcon className="size-7 md:size-8" />
      <span className="absolute top-0.5 right-0.5 size-3.5 rounded-full border-2 border-white bg-emerald-400" aria-hidden="true" />
    </a>
  );
}
