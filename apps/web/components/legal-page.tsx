'use client';

import Link from 'next/link';
import type { ReactElement } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { PublicFrame } from '@/components/ui/public-frame';
import { DocumentTitle } from '@/components/ui/document-title';

interface LegalPageProps {
  titleKey: TranslationKey;
  updatedKey: TranslationKey;
  bodyKey: TranslationKey;
}

export default function LegalPage({ titleKey, updatedKey, bodyKey }: LegalPageProps): ReactElement {
  const { t } = useI18n();

  return (
    <PublicFrame>
      <DocumentTitle title={`${t(titleKey)} — Post Engineer`} />
      <Link href="/" className="text-sm text-muted-text hover:text-ink">
        ← Post Engineer
      </Link>
      <h1 className="mt-6 text-3xl font-bold tracking-tight text-ink sm:text-4xl">
        {t(titleKey)}
      </h1>
      <p className="mt-2 text-sm text-faint">{t(updatedKey)}</p>
      <div className="mt-8 space-y-4 rounded-3xl border border-hairline bg-card p-6 leading-relaxed text-ink-soft shadow-sm sm:p-8">
        {t(bodyKey).split('\n\n').map((paragraph) => (
          <p key={paragraph.slice(0, 32)}>{paragraph}</p>
        ))}
      </div>
      <p className="mt-6 text-sm text-muted-text">
        {t('footer.support')}:{' '}
        <a href="mailto:madebyryandev@gmail.com" className="font-medium text-brand hover:underline">
          madebyryandev@gmail.com
        </a>
      </p>
    </PublicFrame>
  );
}
