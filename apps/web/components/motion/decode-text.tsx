'use client';

import { useEffect, useState } from 'react';
import { motionEnabled } from '@/lib/motion';

const DECODE_MS = 800;
const FRAME_MS = 40;
const GLYPHS = 'abcdefghijkmnopqrstuvwxyz0123456789';

export function scrambleText(text: string, progress: number, tick: number): string {
  const locked = Math.floor(text.length * progress);
  return Array.from(text, (letter, index) => {
    if (index < locked || !/[\p{L}\p{N}]/u.test(letter)) return letter;
    return GLYPHS.charAt((index * 7 + tick * 11) % GLYPHS.length);
  }).join('');
}

export function DecodeText({ text }: { text: string }): React.ReactElement {
  const [frame, setFrame] = useState<string | null>(null);

  useEffect(() => {
    if (!motionEnabled()) return;
    let tick = 0;
    const timer = setInterval(() => {
      tick += 1;
      const progress = (tick * FRAME_MS) / DECODE_MS;
      if (progress >= 1) clearInterval(timer);
      setFrame(progress >= 1 ? null : scrambleText(text, progress, tick));
    }, FRAME_MS);
    return () => clearInterval(timer);
  }, [text]);

  return (
    <span className="relative inline-block">
      <span className={frame === null ? undefined : 'opacity-0'}>{text}</span>
      {frame === null ? null : <span aria-hidden="true" className="absolute inset-0">{frame}</span>}
    </span>
  );
}
