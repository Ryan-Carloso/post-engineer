import { DOC_PAGES, docLocales, docPath } from '@/lib/docs/registry';
import { SITE_URL } from './public-links';

const STATIC_PAGES = ['/landing', '/recipes', '/privacy', '/terms'] as const;

export const PUBLIC_PAGES: readonly string[] = [
  ...STATIC_PAGES,
  ...DOC_PAGES.flatMap((page) => docLocales(page).map((locale) => docPath(page, locale))),
];

export function publicPageUrls(): string[] {
  return PUBLIC_PAGES.map((page) => `${SITE_URL}${page}`);
}
