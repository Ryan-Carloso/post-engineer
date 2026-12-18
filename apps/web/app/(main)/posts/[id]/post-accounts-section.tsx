'use client';

import type { ReactNode } from 'react';
import { PROVIDER_BRANDS, ProviderBrandIcon } from '@/components/provider-brand-icon';
import { useI18n } from '@/lib/i18n/provider';
import type { PublishLink } from '@/lib/publish-links';
import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/providers/registry';
import type { AccountCardData } from './account-cards';
import { SectionLabel } from '@/components/ui/section-label';

export interface ProviderAccountGroup {
  provider: SocialProvider;
  accounts: AccountCardData[];
}

export function groupAccountsByProvider(accounts: AccountCardData[]): ProviderAccountGroup[] {
  return SOCIAL_PROVIDERS
    .map((provider) => ({ provider, accounts: accounts.filter((account) => account.type === provider) }))
    .filter((group) => group.accounts.length > 0);
}

const EMPTY_PUBLISH_LINKS: PublishLink[] = [];

export function PostAccountsSection({
  accounts,
  publishLinks = EMPTY_PUBLISH_LINKS,
}: {
  accounts: AccountCardData[];
  publishLinks?: PublishLink[];
}): ReactNode {
  const { t } = useI18n();
  if (accounts.length === 0 && publishLinks.length === 0) return null;
  const groups = groupAccountsByProvider(accounts);
  for (const provider of SOCIAL_PROVIDERS) {
    const hasLink = publishLinks.some((link) => link.provider === provider);
    if (hasLink && !groups.some((group) => group.provider === provider)) {
      groups.push({ provider, accounts: [] });
    }
  }
  groups.sort((a, b) => SOCIAL_PROVIDERS.indexOf(a.provider) - SOCIAL_PROVIDERS.indexOf(b.provider));
  return (
    <section aria-label={t('posts.accountsLabel')} className="mt-6">
      <SectionLabel>{t('posts.accountLabel')}</SectionLabel>
      <div className="mt-3 space-y-4">
        {groups.map((group) => {
          const label = t(PROVIDER_BRANDS[group.provider].labelKey);
          return (
            <div key={group.provider} role="group" aria-label={label}>
              <div className="grid gap-3">
                {group.accounts.map((account) => (
                  <div key={`${account.type}:${account.id}`} className="flex items-center gap-3">
                    <ProviderBrandIcon provider={group.provider} />
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-ink">{label}</h3>
                      <p className="wrap-break-word text-sm text-muted-foreground">{account.name}</p>
                      {account.handle !== undefined && account.handle !== account.name && (
                        <p className="wrap-break-word text-sm text-muted-foreground">{account.handle}</p>
                      )}
                    </div>
                  </div>
                ))}
                {group.accounts.length === 0 && (
                  <div className="flex items-center gap-3">
                    <ProviderBrandIcon provider={group.provider} />
                    <h3 className="text-base font-bold text-ink">{label}</h3>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
