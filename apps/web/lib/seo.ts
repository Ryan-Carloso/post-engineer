import { DOC_PAGES, docLocales, docPath } from '@/lib/docs/registry';
import { GITHUB_URL, SITE_URL } from './public-links';

export { GITHUB_URL, SITE_URL };

export const OG_IMAGE_PATH = '/og.png';

export const OG_IMAGE_ALT =
  'Post Engineer — personas de IA no YouTube e Fanvue';

export const LEGAL_UPDATED_AT = '2026-12-28';

export const LANDING_TITLE =
  'Post Engineer — publique personas de IA no YouTube e Fanvue';

export const LANDING_TITLE_EN =
  'Post Engineer — publish AI personas on YouTube and Fanvue';

export const LANDING_DESCRIPTION =
  'Agende e publique o conteúdo de cada persona de IA no YouTube, Fanvue e outras redes, pelo painel ou por um agente via MCP.';

const STATIC_PAGES = ['/landing', '/recipes', '/privacy', '/terms'] as const;

export const PUBLIC_PAGES: readonly string[] = [
  ...STATIC_PAGES,
  ...DOC_PAGES.flatMap((page) => docLocales(page).map((locale) => docPath(page, locale))),
];

export function publicPageUrls(): string[] {
  return PUBLIC_PAGES.map((page) => `${SITE_URL}${page}`);
}

export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export interface FaqItem {
  question: string;
  answer: string;
}

export interface FaqJsonLd {
  '@context': 'https://schema.org';
  '@type': 'FAQPage';
  mainEntity: Array<{
    '@type': 'Question';
    name: string;
    acceptedAnswer: { '@type': 'Answer'; text: string };
  }>;
}

export function buildFaqJsonLd(items: readonly FaqItem[]): FaqJsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question' as const,
      name: item.question,
      acceptedAnswer: { '@type': 'Answer' as const, text: item.answer },
    })),
  };
}
