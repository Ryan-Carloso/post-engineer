'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { Play } from 'lucide-react';
import type { EmbedProvider } from '@/lib/contracts/providers';
import { PROVIDER_LABELS } from '@/lib/account-options';
import type { PublishLink } from '@/lib/publish-links';
import { resolvePublishEmbed, youtubeThumbnailUrl } from '@/lib/publish-embed';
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

const EMBED_LOAD_TIMEOUT_MS = 10_000;

export function PublishedEmbed({
  links,
  thumbnailUrl = null,
}: {
  links: PublishLink[];
  thumbnailUrl?: string | null;
}): React.JSX.Element | null {
  const { t } = useI18n();
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [customFailed, setCustomFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const embed = resolvePublishEmbed(links);
  const provider = embed === null ? '' : PROVIDER_LABELS[embed.provider];
  const providerThumbnail = embed?.provider === 'youtube' ? youtubeThumbnailUrl(links) : null;
  let posterUrl = providerThumbnail;
  if (thumbnailUrl !== null && !customFailed) posterUrl = thumbnailUrl;
  if (posterFailed) posterUrl = null;
  let embedUrl = '';
  if (embed !== null) embedUrl = embed.provider === 'youtube' ? `${embed.embedUrl}?autoplay=1` : embed.embedUrl;
  const frameVisible = embed !== null && !failed && (posterUrl === null || playing);
  useEffect(() => {
    if (!frameVisible || loaded) return;
    const timer = window.setTimeout(() => setFailed(true), EMBED_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [frameVisible, loaded]);
  if (embed === null) return null;
  const openLink = (
    <a
      href={embed.postUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-2 inline-block text-xs font-semibold text-primary underline-offset-4 hover:underline"
    >
      {t('posts.openOnProvider', { provider })}
    </a>
  );

  if (posterUrl !== null && (!playing || failed)) {
    return (
      <div className="mt-4">
        <div className="relative overflow-hidden rounded-2xl bg-black">
          <Image
            src={posterUrl}
            alt={t('posts.postThumbnailTitle', { provider })}
            width={1280}
            height={720}
            unoptimized
            onError={() => {
              if (posterUrl === thumbnailUrl && providerThumbnail !== null) setCustomFailed(true);
              else setPosterFailed(true);
            }}
            className="mx-auto aspect-video w-full max-w-2xl object-cover opacity-90"
          />
          {!failed && (
            <button
              type="button"
              aria-label={t('posts.playVideo')}
              onClick={() => setPlaying(true)}
              className="absolute inset-0 flex items-center justify-center"
            >
              <span className="flex size-16 items-center justify-center rounded-full bg-black/65 text-white">
                <Play className="size-7 fill-current" aria-hidden />
              </span>
            </button>
          )}
        </div>
        {failed && openLink}
      </div>
    );
  }

  if (failed) {
    return <div className="mt-4 rounded-2xl bg-secondary px-3.5 py-2.5">{openLink}</div>;
  }

  return (
    <div className="mt-4">
      <div className="overflow-hidden rounded-2xl bg-black">
        <iframe
          onLoad={() => setLoaded(true)}
          src={embedUrl}
          title={t('posts.publishedEmbedTitle', { provider })}
          className={cn('block border-0', EMBED_FRAME_CLASS[embed.provider])}
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-presentation"
        />
      </div>
      {openLink}
    </div>
  );
}
