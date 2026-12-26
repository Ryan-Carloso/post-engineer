'use client';

import { useLayoutEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

interface SlidingHighlightProps {
  activeSelector: string;
  className: string;
}

export function SlidingHighlight({ activeSelector, className }: SlidingHighlightProps): React.ReactElement {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const highlight = ref.current;
    const track = highlight?.parentElement;
    if (!highlight || !track) return;

    const place = (): void => {
      const active = track.querySelector<HTMLElement>(activeSelector);
      if (active === null) {
        highlight.style.opacity = '0';
        return;
      }
      const wasHidden = highlight.style.opacity !== '1';
      highlight.style.transitionProperty = wasHidden ? 'none' : 'transform, width, height';
      highlight.style.width = `${active.offsetWidth}px`;
      highlight.style.height = `${active.offsetHeight}px`;
      highlight.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
      highlight.style.opacity = '1';
    };

    place();
    const mutations = new MutationObserver(place);
    mutations.observe(track, {
      subtree: true,
      childList: true,
      attributeFilter: ['data-state', 'aria-selected', 'aria-pressed', 'aria-current'],
    });
    const resizes = new ResizeObserver(place);
    resizes.observe(track);
    return () => {
      mutations.disconnect();
      resizes.disconnect();
    };
  }, [activeSelector]);

  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-sliding-highlight=""
      className={cn('pointer-events-none absolute top-0 left-0 opacity-0 duration-250 ease-out', className)}
    />
  );
}
