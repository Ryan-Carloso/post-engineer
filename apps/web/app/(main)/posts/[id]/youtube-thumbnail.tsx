'use client';

import Image from 'next/image';
import type { PublishLink } from '@/lib/publish-links';
import { youtubeThumbnailUrl } from '@/lib/publish-embed';
import { useI18n } from '@/lib/i18n/provider';
import { FieldHint } from '@/components/ui/form-field';

export function YoutubeThumbnail({
  customThumbnailUrl,
  links,
}: {
  customThumbnailUrl: string | null;
  links: PublishLink[];
}): React.JSX.Element | null {
  const { t } = useI18n();
  const publishedUrl = youtubeThumbnailUrl(links);
  const url = customThumbnailUrl ?? publishedUrl;
  if (url === null) return null;
  const hint =
    customThumbnailUrl !== null ? t('posts.youtubeThumbnailCustomHint') : t('posts.youtubeThumbnailPublishedHint');
  return (
    <section aria-label={t('posts.youtubeThumbnailTitle')} className="mt-6">
      <h2 className="text-sm font-semibold text-primary">{t('posts.youtubeThumbnailTitle')}</h2>
      <div className="mt-3 overflow-hidden rounded-2xl bg-black">
        <Image
          src={url}
          alt={t('posts.youtubeThumbnailTitle')}
          width={1280}
          height={720}
          unoptimized
          className="mx-auto aspect-video w-full max-w-2xl object-cover"
        />
      </div>
      <FieldHint className="mt-2">{hint}</FieldHint>
    </section>
  );
}
