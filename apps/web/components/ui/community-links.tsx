'use client';

import { Star } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { GitHubIcon, WhatsAppIcon } from '@/lib/ui';

export interface CommunityLinksProps {
  whatsappUrl: string;
  whatsappGroupUrl: string;
  githubUrl: string;
  className?: string;
}

const LINK_CLASS =
  'inline-flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';

export function CommunityLinks({ whatsappUrl, whatsappGroupUrl, githubUrl, className }: CommunityLinksProps) {
  const { t } = useI18n();
  return (
    <div data-testid="community-links" className={cn('space-y-2', className)}>
      <p className="text-xs font-semibold tracking-wide text-muted-text">{t('access.communityQuestions')}</p>
      <div className="grid grid-cols-2 gap-2">
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noreferrer"
          data-testid="community-whatsapp"
          className={cn(LINK_CLASS, 'border border-line bg-card text-ink hover:bg-sunken')}
        >
          <span className="text-success"><WhatsAppIcon /></span>
          {t('access.communityWhatsapp')}
        </a>
        <a
          href={whatsappGroupUrl}
          target="_blank"
          rel="noreferrer"
          data-testid="community-whatsapp-group"
          className={cn(LINK_CLASS, 'border border-line bg-card text-ink hover:bg-sunken')}
        >
          <WhatsAppIcon />
          {t('access.communityWhatsappGroup')}
        </a>
      </div>
      <a
        href={githubUrl}
        target="_blank"
        rel="noreferrer"
        data-testid="community-github-star"
        className={cn(LINK_CLASS, 'w-full bg-ink text-card hover:opacity-90')}
      >
        <GitHubIcon />
        {t('access.communityStar')}
        <Star className="size-3.5 fill-warning text-warning" aria-hidden />
      </a>
    </div>
  );
}
