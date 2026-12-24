'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { cn } from '@/lib/utils';
import { ImageIcon } from '@/lib/ui';
import { logger } from '@/lib/logger';
import { describeImageSource } from '@/lib/image-source';

export interface PersonaAvatarProps {
  avatarUrl?: string;
  photoUrl?: string;
  name: string;
  className?: string;
  size?: number;
}

function displayCandidates(avatarUrl?: string, photoUrl?: string): string[] {
  const urls: string[] = [];
  if (typeof avatarUrl === 'string' && avatarUrl.length > 0) urls.push(avatarUrl);
  if (typeof photoUrl === 'string' && photoUrl.length > 0) urls.push(photoUrl);
  return urls;
}

function personaInitials(name: string): string {
  const tokens = name.trim().replace(/^@+/, '').match(/[\p{L}\p{N}]+/gu) ?? [];
  return tokens.slice(0, 2).map((token) => token[0]?.toUpperCase() ?? '').join('');
}

export default function PersonaAvatar({
  avatarUrl,
  photoUrl,
  name,
  className,
  size = 48,
}: PersonaAvatarProps) {
  const candidates = displayCandidates(avatarUrl, photoUrl);
  const initials = personaInitials(name);
  const candidatesKey = candidates.join('|');
  const [imageState, setImageState] = useState<{ key: string; failedCount: number; loadedUrl: string | null }>({
    key: candidatesKey,
    failedCount: 0,
    loadedUrl: null,
  });
  const failedCount = imageState.key === candidatesKey ? imageState.failedCount : 0;
  const loadedUrl = imageState.key === candidatesKey ? imageState.loadedUrl : null;
  const loggedEmptyChain = useRef<string | null>(null);
  const imageUrl = candidates[failedCount];
  const imageFailed = failedCount >= candidates.length;

  useEffect(() => {
    if (imageUrl !== undefined) {
      loggedEmptyChain.current = null;
      return;
    }
    if (loggedEmptyChain.current === candidatesKey) return;
    loggedEmptyChain.current = candidatesKey;
    logger.debug('[persona-avatar] no avatar source, showing initials', { name });
  }, [candidatesKey, imageUrl, name]);

  const handleImageLoad = () => {
    if (imageUrl === undefined) return;
    setImageState((current) => ({
      key: candidatesKey,
      failedCount: current.key === candidatesKey ? current.failedCount : 0,
      loadedUrl: imageUrl,
    }));
  };

  const handleImageError = (event: React.SyntheticEvent<HTMLImageElement>) => {
    if (!event.currentTarget.isConnected) return;
    setImageState((current) => ({
      key: candidatesKey,
      failedCount: (current.key === candidatesKey ? current.failedCount : 0) + 1,
      loadedUrl: current.key === candidatesKey ? current.loadedUrl : null,
    }));
    logger.warn('[persona-avatar] avatar image failed to load', {
      name,
      source: describeImageSource(imageUrl),
    });
  };

  const imageLoading = imageUrl !== undefined && !imageFailed && loadedUrl !== imageUrl;
  let content: React.ReactElement;
  if (imageUrl !== undefined && !imageFailed) {
    content = (
      <Image
        src={imageUrl}
        alt={name}
        width={size}
        height={size}
        unoptimized
        onLoad={handleImageLoad}
        onError={handleImageError}
        className={cn('size-full object-cover transition-opacity duration-150', imageLoading && 'opacity-0')}
      />
    );
  } else if (initials.length > 0) {
    content = (
      <span className="text-sm font-bold" aria-hidden="true">
        {initials}
      </span>
    );
  } else {
    content = <ImageIcon />;
  }

  return (
    <span
      data-ui-diff-mask=""
      aria-busy={imageLoading || undefined}
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-sunken text-ink-soft ring-2 ring-hairline',
        className,
      )}
      style={{ width: size, height: size }}
    >
      {content}
    </span>
  );
}
