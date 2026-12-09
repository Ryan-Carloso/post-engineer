'use client';

import type { ReactNode } from 'react';
import AccountCard from '@/components/account-card';
import { PROVIDER_BRANDS, ProviderBrandIcon } from '@/components/provider-brand-icon';
import { useI18n } from '@/lib/i18n/provider';
import type { PublishLink } from '@/lib/publish-links';
import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/providers/registry';
import type { AccountCardData } from './account-cards';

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
  const linkNode = (link: PublishLink) => (
    <a
      key={`${link.provider}:${link.url}`}
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-2 inline-block text-xs font-semibold text-primary underline-offset-4 hover:underline"
    >
      {t('posts.openPublishedPost')}
    </a>
  );
  return (
    <section aria-label={t('posts.accountsLabel')} className="mt-6">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {t('posts.accountsLabel')}
      </p>
      <div className="mt-3 space-y-4">
        {groups.map((group) => {
          const label = t(PROVIDER_BRANDS[group.provider].labelKey);
          const groupLinks = publishLinks.filter((link) => link.provider === group.provider);
          const unmatched = groupLinks.filter(
            (link) => !group.accounts.some((account) => account.id === link.accountId),
          );
          const assigned = new Map<string, PublishLink[]>();
          for (const link of groupLinks) {
            const owner = group.accounts.find((account) => account.id === link.accountId)
              ?? (link.accountId === undefined ? group.accounts[0] : undefined);
            if (owner === undefined) continue;
            const existing = assigned.get(owner.id);
            if (existing === undefined) assigned.set(owner.id, [link]);
            else existing.push(link);
          }
          const orphanLinks = unmatched.filter((link) => link.accountId !== undefined || group.accounts.length === 0);
          return (
            <div key={group.provider} role="group" aria-label={label}>
              <div className="flex items-center gap-2.5">
                <ProviderBrandIcon provider={group.provider} />
                <h3 className="text-sm font-semibold text-ink">{label}</h3>
                {group.accounts.length > 0 && <span className="text-sm font-medium text-faint">({group.accounts.length})</span>}
              </div>
              <div className="mt-2 grid gap-3">
                {group.accounts.map((account) => (
                  <div key={`${account.type}:${account.id}`}>
                    <AccountCard
                      type={account.type}
                      name={account.name}
                      email={account.email}
                      thumbnail={account.thumbnail}
                      handle={account.handle}
                      fullName
                    />
                    {assigned.get(account.id)?.map(linkNode)}
                  </div>
                ))}
                {orphanLinks.map(linkNode)}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
