import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import LegalPage from '@/components/legal-page';
import { legalI18nPt } from '@/lib/i18n/locales/pt/legal';

export const metadata: Metadata = {
  title: `${legalI18nPt.termsTitle} — Post Engineer`,
};

export default function TermsPage(): ReactElement {
  return <LegalPage titleKey="legal.termsTitle" updatedKey="legal.termsUpdated" bodyKey="legal.termsBody" />;
}
