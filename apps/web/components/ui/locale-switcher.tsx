'use client';

import { LOCALES } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

export function LocaleSwitcher({ className }: { className?: string }) {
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
            option.value === locale
              ? 'bg-card text-ink shadow-sm'
              : 'text-muted-text hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
