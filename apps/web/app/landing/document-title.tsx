'use client';

import { useI18n } from '@/lib/i18n/provider';
import { LANDING_TITLE, LANDING_TITLE_EN } from '@/lib/seo';
import { DocumentTitle } from '@/components/ui/document-title';

export function LandingDocumentTitle() {
  const { locale } = useI18n();
  return <DocumentTitle title={locale === 'en' ? LANDING_TITLE_EN : LANDING_TITLE} />;
}
