import type { Locale } from './i18n/types';

const LOCALE_TAGS: Record<Locale, string> = { pt: 'pt-BR', en: 'en-US' };

export function formatDateTime(value: string, locale: Locale, timeZone?: string | null): string {
  const tag = LOCALE_TAGS[locale];
  if (timeZone) {
    try {
      return new Date(value).toLocaleString(tag, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone,
      });
    } catch {
      console.warn(`Ignoring invalid schedule timezone: ${timeZone}`);
    }
  }
  return new Date(value).toLocaleString(tag, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}
