import { useState } from 'react';
import Image from 'next/image';
import { Play } from 'lucide-react';
import type { SlotDetailPayload } from '@/lib/api';
import type { PublishLink } from '@/lib/publish-links';
import { resolvePublishEmbed, youtubeThumbnailUrl } from '@/lib/publish-embed';
import { useI18n } from '@/lib/i18n/provider';
import { SlotImagePreview } from './slot-image-preview';
import { PublishedEmbed } from './published-embed';
import { MediaUnavailable } from './media-unavailable';
import { YoutubeThumbnail } from './youtube-thumbnail';

const MediaFacade = ({ src, posterUrl }: { src: string; posterUrl: string | null }) => {
  const { t } = useI18n();
  const [playing, setPlaying] = useState(false);
  if (posterUrl === null || playing) {
    return (
      <div className="overflow-hidden rounded-xl bg-black">
        <video src={src} controls autoPlay={playing} className="mx-auto h-auto max-h-[70vh] w-full" />
      </div>
    );
  }
  return (
    <div className="relative overflow-hidden rounded-xl bg-black">
      <Image
        src={posterUrl}
        alt={t('posts.youtubeThumbnailTitle')}
        width={1280}
        height={720}
        unoptimized
        className="aspect-video w-full object-cover"
      />
      <button
        type="button"
        aria-label={t('posts.playVideo')}
        onClick={() => setPlaying(true)}
        className="group absolute inset-0 flex items-center justify-center"
      >
        <span className="flex size-16 items-center justify-center rounded-full bg-black/65 text-white transition-colors group-hover:bg-black/80">
          <Play className="size-7 fill-current" aria-hidden />
        </span>
      </button>
    </div>
  );
};

export function slotMediaNode(slot: SlotDetailPayload['slot'], publishLinks: PublishLink[]): React.JSX.Element {
  const posterUrl = slot.customThumbnailUrl ?? youtubeThumbnailUrl(publishLinks);
  const published = slot.status === 'published';
  if (!published && slot.media !== null && slot.media !== undefined && slot.media.kind !== 'text') {
    if (slot.media.url === null) return <MediaUnavailable posterUrl={slot.customThumbnailUrl} />;
    if (slot.media.kind === 'image') return <SlotImagePreview src={slot.media.url} />;
    return <MediaFacade src={slot.media.url} posterUrl={posterUrl} />;
  }
  if (resolvePublishEmbed(publishLinks) !== null) {
    return <PublishedEmbed links={publishLinks} thumbnailUrl={slot.customThumbnailUrl} />;
  }
  if (slot.customThumbnailUrl !== null) {
    return <YoutubeThumbnail customThumbnailUrl={slot.customThumbnailUrl} links={publishLinks} />;
  }
  return <PublishedEmbed links={publishLinks} thumbnailUrl={slot.customThumbnailUrl} />;
}

export const EMPTY_DAILY_METRICS: SlotDetailPayload['dailyMetrics'] = [];
export const EMPTY_LIVE: SlotDetailPayload['live'] = [];
export const EMPTY_PROVIDERS: readonly string[] = [];
export const EMPTY_NATIVE_ACCOUNTS: SlotDetailPayload['nativeAccounts'] = [];
