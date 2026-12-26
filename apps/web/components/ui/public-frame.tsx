import type { ReactNode } from 'react';

import SiteFooter from '@/components/site-footer';
import WhatsAppFloatingButton from '@/components/ui/whatsapp-button';

export function PublicFrame({
  header,
  mainClassName = 'mx-auto w-full max-w-3xl flex-1 px-5 py-16',
  children,
}: {
  header?: ReactNode;
  mainClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      {header}
      <main className={mainClassName}>{children}</main>
      <SiteFooter />
      <WhatsAppFloatingButton />
    </div>
  );
}
