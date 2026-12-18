import type { HTMLAttributes, Ref } from 'react';

import { cn } from '@/lib/utils';

export type CardElement = 'div' | 'section' | 'article' | 'header' | 'aside' | 'li' | 'form';
export type CardPadding = 'none' | 'sm' | 'md' | 'lg';
export type CardVariant = 'default' | 'clipped';

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: '',
  sm: 'p-4',
  md: 'p-5 sm:p-6',
  lg: 'p-4 lg:p-6',
};

const VARIANT_CLASSES: Record<CardVariant, string> = {
  default: 'shadow-sm',
  clipped: 'overflow-hidden shadow-[0_1px_2px_rgba(16,23,40,0.02)]',
};

export function Card({
  as: Element = 'div',
  padding = 'md',
  variant = 'default',
  className,
  ref,
  ...props
}: HTMLAttributes<HTMLElement> & {
  as?: CardElement;
  padding?: CardPadding;
  variant?: CardVariant;
  ref?: Ref<HTMLElement>;
}) {
  const setRef = (node: HTMLElement | null): void => {
    if (typeof ref === 'function') ref(node);
    else if (ref !== undefined && ref !== null) ref.current = node;
  };
  return (
    <Element
      ref={setRef}
      className={cn(
        'rounded-2xl border border-line bg-card text-card-foreground',
        VARIANT_CLASSES[variant],
        PADDING_CLASSES[padding],
        className,
      )}
      {...props}
    />
  );
}
