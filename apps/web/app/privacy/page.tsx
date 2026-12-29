import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import LegalPage from '@/components/legal-page';
import { legalI18nPt } from '@/lib/i18n/locales/pt/legal';

export const metadata: Metadata = {
  title: `${legalI18nPt.privacyTitle} — Post Engineer`,
};

export default function PrivacyPage(): ReactElement {
  return <LegalPage titleKey="legal.privacyTitle" updatedKey="legal.privacyUpdated" bodyKey="legal.privacyBody" />;
}
