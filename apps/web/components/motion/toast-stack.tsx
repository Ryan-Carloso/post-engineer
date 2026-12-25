'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

const GAP_PX = 8;
const PEEK_PX = 10;
const DEPTH_SCALE = 0.05;

export interface ToastItem {
  id: number;
  message: string;
  suggestions: string[];
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps): React.ReactElement {
  const { t } = useI18n();
  const stackRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [heights, setHeights] = useState<number[]>([]);

  useLayoutEffect(() => {
    const cards = Array.from(stackRef.current?.children ?? []);
    setHeights(cards.map((card) => (card instanceof HTMLElement ? card.offsetHeight : 0)));
  }, [toasts]);

  const transformAt = (index: number): string => {
    const depth = toasts.length - 1 - index;
    if (!expanded) return `translateY(${-PEEK_PX * depth}px) scale(${1 - DEPTH_SCALE * depth})`;
    const below = heights.slice(index + 1).reduce((total, height) => total + height + GAP_PX, 0);
    return `translateY(${-below}px)`;
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4" aria-live="polite">
      <div
        ref={stackRef}
        data-expanded={expanded}
        onPointerEnter={() => setExpanded(true)}
        onPointerLeave={() => setExpanded(false)}
        onFocus={() => setExpanded(true)}
        onBlur={() => setExpanded(false)}
        className="grid w-full max-w-md items-end"
      >
        {toasts.map((toast, index) => (
          <div
            key={toast.id}
            role="alert"
            style={{ transform: transformAt(index) }}
            className={cn(
              'pointer-events-auto relative col-start-1 row-start-1 flex w-full origin-bottom motion-enter items-start gap-3 rounded-xl border border-line bg-card px-4 py-3 shadow-lg transition-transform duration-300 ease-out',
              'before:absolute before:inset-x-0 before:top-full before:h-2',
            )}
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-destructive">{toast.message}</p>
              {toast.suggestions.length > 0 && (
                <ul className="mt-1 list-disc pl-4 text-xs text-ink-soft">
                  {toast.suggestions.slice(0, 2).map((suggestion) => (
                    <li key={suggestion}>{suggestion}</li>
                  ))}
                </ul>
              )}
            </div>
            <button
              type="button"
              aria-label={t('posts.toastDismiss')}
              onClick={() => onDismiss(toast.id)}
              className="shrink-0 rounded-md p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
