'use client';

import type { EmbedProvider } from '@/lib/contracts/providers';
import { PROVIDER_LABELS } from '@/lib/account-options';
import type { PublishLink } from '@/lib/publish-links';
import { resolvePublishEmbed } from '@/lib/publish-embed';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

const EMBED_FRAME_CLASS: Record<EmbedProvider, string> = {
  youtube: 'mx-auto aspect-video w-full max-w-2xl',
  instagram: 'mx-auto aspect-[4/5] w-full max-w-[420px]',
  facebook: 'mx-auto aspect-video w-full max-w-2xl',
  threads: 'mx-auto aspect-[4/5] w-full max-w-[420px]',
  telegram: 'mx-auto aspect-[4/5] w-full max-w-[420px]',
  rumble: 'mx-auto aspect-video w-full max-w-2xl',
  '3speak': 'mx-auto aspect-video w-full max-w-2xl',
  pinterest: 'mx-auto aspect-[2/3] w-full max-w-[345px]',
  linkedin: 'mx-auto aspect-video w-full max-w-2xl',
};

export function PublishedEmbed({ links }: { links: PublishLink[] }): React.JSX.Element | null {
  const { t } = useI18n();
  const embed = resolvePublishEmbed(links);
  if (embed === null) return null;
  const provider = PROVIDER_LABELS[embed.provider];

  return (
    <div className="mt-4">
      <div className="overflow-hidden rounded-2xl bg-black">
        <iframe
          src={embed.embedUrl}
          title={t('posts.publishedEmbedTitle', { provider })}
          className={cn('block border-0', EMBED_FRAME_CLASS[embed.provider])}
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation"
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t('posts.publishedEmbedHint', { provider })}</p>
    </div>
  );
}
