'use client';

import { useI18n } from '@/lib/i18n/provider';
import { GITHUB_URL, WHATSAPP_GROUP_URL, whatsappUrl } from '@/lib/public-links';
import { GitHubIcon, WhatsAppIcon } from '@/lib/ui';
import { cn } from '@/lib/utils';

const LINK_CLASS =
  'flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-sm font-medium text-ink hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand [&>svg]:size-4 [&>svg]:shrink-0';

export function CommunityLinks({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <div data-testid="community-links" className={cn('flex flex-col', className)}>
      <a
        href={whatsappUrl(t('pricing.whatsappHelp'))}
        target="_blank"
        rel="noreferrer"
        data-testid="community-whatsapp"
        className={LINK_CLASS}
      >
        <WhatsAppIcon />
        {t('access.communityWhatsapp')}
      </a>
      <a href={WHATSAPP_GROUP_URL} target="_blank" rel="noreferrer" data-testid="community-whatsapp-group" className={LINK_CLASS}>
        <WhatsAppIcon />
        {t('access.communityWhatsappGroup')}
      </a>
      <a href={GITHUB_URL} target="_blank" rel="noreferrer" data-testid="community-github-star" className={LINK_CLASS}>
        <GitHubIcon />
        {t('access.communityStar')}
      </a>
    </div>
  );
}
