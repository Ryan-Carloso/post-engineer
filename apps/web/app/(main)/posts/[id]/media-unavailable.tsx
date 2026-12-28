'use client';

import Image from 'next/image';
import { useI18n } from '@/lib/i18n/provider';

export function MediaUnavailable({ posterUrl }: { posterUrl: string | null }): React.JSX.Element {
  const { t } = useI18n();
  const poster = posterUrl === null ? (
    <div
      aria-label="media-unavailable"
      className="flex aspect-video w-full items-center justify-center px-4 text-center text-sm text-muted-foreground"
    >
      {t('posts.mediaUnavailable')}
    </div>
  ) : (
    <Image
      src={posterUrl}
      alt={t('posts.youtubeThumbnailTitle')}
      width={1280}
      height={720}
      unoptimized
      className="aspect-video w-full object-cover"
    />
  );
  return <div className="overflow-hidden rounded-xl bg-black">{poster}</div>;
}
