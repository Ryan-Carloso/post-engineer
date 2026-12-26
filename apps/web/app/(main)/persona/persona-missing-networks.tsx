'use client';

import Link from 'next/link';
import { Plus } from 'lucide-react';
import { ProviderIcon } from '@/components/provider-icon';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';
import type { PublishingProvider } from './persona-publishing-accounts-binding';

export function PersonaMissingNetworks({ missing }: { missing: readonly { provider: PublishingProvider; label: string }[] }) {
  const { t } = useI18n();
  if (missing.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-hairline pt-4" data-testid="persona-missing-networks">
      <Button asChild variant="outline" size="sm">
        <Link href="/accounts">
          <Plus aria-hidden />
          {t('persona.connectAccounts')}
        </Link>
      </Button>
      <ul className="flex flex-wrap items-center gap-2.5 opacity-70 [&_svg]:size-4" aria-label={t('persona.publishingAccountsMissing')}>
        {missing.map(({ provider, label }) => (
          <li key={provider} title={label}>
            <ProviderIcon provider={provider} />
            <span className="sr-only">{label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
