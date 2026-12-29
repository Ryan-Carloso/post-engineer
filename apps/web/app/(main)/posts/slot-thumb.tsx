'use client';

import Image from 'next/image';
import { useState } from 'react';
import { FileText, ImageIcon, Play, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { displayMediaKind, type SlotMedia, type SlotMediaKind } from '@/lib/slot-detail';

const KIND_ICON: Record<SlotMediaKind, LucideIcon> = { text: FileText, image: ImageIcon, upload: Play };

export function SlotThumb({ media, className }: { media: SlotMedia | null | undefined; className?: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = media?.url ?? null;
  const kind = media ? displayMediaKind(media.kind, media.contentType) : null;
  const FallbackIcon = kind === null ? Play : KIND_ICON[kind];
  const markFailed = (): void => setFailedUrl(url);

  return (
    <span className={cn('relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-sunken text-faint', className)}>
      <FallbackIcon aria-hidden className="size-5" />
      {url !== null && failedUrl !== url && kind === 'image' && (
        <Image src={url} alt="" fill unoptimized sizes="64px" className="object-cover" onError={markFailed} />
      )}
      {url !== null && failedUrl !== url && kind === 'upload' && (
        <video
          src={`${url}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          aria-hidden
          tabIndex={-1}
          className="absolute inset-0 size-full object-cover"
          onError={markFailed}
        />
      )}
    </span>
  );
}
