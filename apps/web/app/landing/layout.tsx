import type { Metadata } from 'next';
import { ptDictionary } from '@/lib/i18n/pt';
import {
  LANDING_DESCRIPTION,
  LANDING_TITLE,
  OG_IMAGE_ALT,
  OG_IMAGE_PATH,
  SITE_URL,
  buildFaqJsonLd,
  serializeJsonLd,
} from '@/lib/seo';
import {
  buildOrganizationJsonLd,
  buildSoftwareApplicationJsonLd,
  buildWebSiteJsonLd,
} from '@/lib/seo-json-ld';
import { LANDING_FAQ_ENTRIES } from './faq-entries';

export const metadata: Metadata = {
  title: LANDING_TITLE,
  description: LANDING_DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/landing` },
  openGraph: {
    title: LANDING_TITLE,
    description: LANDING_DESCRIPTION,
    url: `${SITE_URL}/landing`,
    siteName: 'Post Engineer',
    locale: 'pt_BR',
    type: 'website',
    images: [
      {
        url: OG_IMAGE_PATH,
        width: 1200,
        height: 630,
        alt: OG_IMAGE_ALT,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: LANDING_TITLE,
    description: LANDING_DESCRIPTION,
    images: [OG_IMAGE_PATH],
  },
};

const LANDING_FAQ = LANDING_FAQ_ENTRIES.map((entry) => ({
  question: ptDictionary.landing[entry.question],
  answer: ptDictionary.landing[entry.answer],
}));

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildFaqJsonLd(LANDING_FAQ)) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildOrganizationJsonLd()) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildWebSiteJsonLd()) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildSoftwareApplicationJsonLd()) }}
      />
    </>
  );
}
