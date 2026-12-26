'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { motionEnabled } from '@/lib/motion';

const FADE_MS = 200;
const CLOSE_MS = 250;

export interface CollapsingRow<T> {
  item: T;
  leaving: boolean;
}

interface LeavingItem<T> {
  item: T;
  index: number;
}

export function removedItem<T>(before: readonly T[], after: readonly T[], keyOf: (item: T) => string): LeavingItem<T> | null {
  if (after.length !== before.length - 1) return null;
  const kept = new Set(after.map(keyOf));
  const index = before.findIndex((item) => !kept.has(keyOf(item)));
  const item = before[index];
  if (item === undefined || before.filter((entry) => kept.has(keyOf(entry))).length !== after.length) return null;
  return { item, index };
}

function closeGap(siblings: readonly Element[], tops: ReadonlyMap<Element, DOMRect>): void {
  for (const sibling of siblings) {
    const before = tops.get(sibling);
    if (before === undefined) continue;
    const now = sibling.getBoundingClientRect();
    const x = before.left - now.left;
    const y = before.top - now.top;
    if (x === 0 && y === 0) continue;
    sibling.animate(
      [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }],
      { duration: CLOSE_MS, easing: 'ease-out' },
    );
  }
}

export function useDeleteCollapse<T, E extends HTMLElement>(
  items: readonly T[],
  keyOf: (item: T) => string,
): { rows: CollapsingRow<T>[]; listRef: RefObject<E | null> } {
  const listRef = useRef<E>(null);
  const signature = items.map(keyOf).join('\n');
  const [seen, setSeen] = useState({ items, signature });
  const [leaving, setLeaving] = useState<LeavingItem<T> | null>(null);

  if (seen.signature !== signature) {
    setSeen({ items, signature });
    setLeaving(motionEnabled() ? removedItem(seen.items, items, keyOf) : null);
  }

  useLayoutEffect(() => {
    const list = listRef.current;
    const row = leaving === null ? undefined : list?.children[leaving.index];
    if (!list || row === undefined) return;
    const fade = row.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out', fill: 'forwards' });
    fade.onfinish = () => {
      const siblings = Array.from(list.children).filter((child) => child !== row);
      const boxes = new Map(siblings.map((sibling) => [sibling, sibling.getBoundingClientRect()]));
      flushSync(() => setLeaving(null));
      closeGap(siblings, boxes);
    };
    return () => fade.cancel();
  }, [leaving]);

  const rows: CollapsingRow<T>[] = items.map((item) => ({ item, leaving: false }));
  if (leaving !== null) rows.splice(leaving.index, 0, { item: leaving.item, leaving: true });
  return { rows, listRef };
}
