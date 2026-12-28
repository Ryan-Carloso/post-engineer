'use client';

import { SlidingHighlight } from '@/components/motion/sliding-highlight';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  tabs = false,
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | null;
  onChange: (value: T) => void;
  tabs?: boolean;
}) {
  return (
    <div role={tabs ? 'tablist' : 'group'} aria-label={label} className="relative inline-flex rounded-lg bg-sunken p-0.5">
      <SlidingHighlight
        activeSelector="[aria-pressed='true'], [aria-selected='true']"
        className="rounded-md bg-card shadow-sm"
      />
      {options.map((option) => {
        const selected = option.value === value;
        const state = tabs ? { role: 'tab', 'aria-selected': selected } : { 'aria-pressed': selected };
        return (
          <Button
            key={option.value}
            type="button"
            variant="ghost"
            {...state}
            onClick={() => onChange(option.value)}
            className={cn(
              'relative h-9 min-h-0 px-3 hover:bg-transparent md:h-7 md:text-xs',
              selected ? 'text-ink' : 'text-muted-text hover:text-ink',
            )}
          >
            {option.label}
          </Button>
        );
      })}
    </div>
  );
}
