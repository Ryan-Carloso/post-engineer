'use client';

import { useEffect, useRef } from 'react';
import type { MediaSelection } from './media-field';

export function useMediaPreviewLifecycle(mediaList: MediaSelection[]): void {
  const mediaListRef = useRef<MediaSelection[]>([]);
  useEffect(() => {
    const previous = mediaListRef.current;
    const nextUrls = new Set(mediaList.map((item) => item.previewUrl));
    for (const item of previous) {
      if (!nextUrls.has(item.previewUrl)) URL.revokeObjectURL(item.previewUrl);
    }
    mediaListRef.current = mediaList;
  }, [mediaList]);

  useEffect(() => {
    return () => {
      for (const item of mediaListRef.current) URL.revokeObjectURL(item.previewUrl);
    };
  }, []);
}
