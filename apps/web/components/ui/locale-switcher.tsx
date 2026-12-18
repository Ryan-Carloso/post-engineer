'use client';

import { useI18n } from '@/lib/i18n/provider';
import { LOCALES } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const BUTTON_STATES = {
  active: 'bg-card text-ink shadow-sm',
  inactive: 'text-muted-text hover:text-ink',
} as const;

export function LocaleSwitcher({ className, buttonClassName }: { className?: string; buttonClassName?: string }) {
  const { locale, setLocale } = useI18n();
  return (
    <div className={cn('flex items-center gap-0.5 rounded-lg bg-sunken p-0.5', className)}>
      {LOCALES.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => setLocale(option.value)}
          aria-pressed={option.value === locale}
          className={cn(
            'rounded-md px-2.5 py-1 text-xs font-semibold transition-colors min-h-0',
            BUTTON_STATES[option.value === locale ? 'active' : 'inactive'],
            buttonClassName,
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
