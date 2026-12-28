'use client';

import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { cn } from '@/lib/utils';
import { PROVIDER_LABEL_KEYS, ProviderIcon } from '@/components/provider-icon';
import { useI18n } from '@/lib/i18n/provider';
import type { PublishLink } from '@/lib/publish-links';
import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/providers/registry';
import type { AccountCardData } from './account-cards';
import { DetailDisclosure } from '@/components/ui/detail-page';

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

function linksFor(group: ProviderAccountGroup, publishLinks: readonly PublishLink[]): { byAccount: Map<string, PublishLink>; loose: PublishLink[] } {
  const byAccount = new Map<string, PublishLink>();
  const loose: PublishLink[] = [];
  const only = group.accounts.length === 1 ? group.accounts[0].id : undefined;
  for (const link of publishLinks) {
    if (link.provider !== group.provider) continue;
    const owner = group.accounts.find((account) => account.id === link.accountId)?.id ?? (link.accountId === undefined ? only : undefined);
    if (owner === undefined || byAccount.has(owner)) loose.push(link);
    else byAccount.set(owner, link);
  }
  return { byAccount, loose };
}

function AccountRow({ provider, account, link }: { provider: SocialProvider; account?: AccountCardData; link?: PublishLink }) {
  const { t } = useI18n();
  const openLabel = t('posts.openOnProvider', { provider: PROVIDER_LABELS[provider] });
  return (
    <div className={cn('relative -mx-2 flex items-center gap-3 rounded-lg p-2', link !== undefined && 'transition-colors hover:bg-sunken')}>
      <span className="flex shrink-0"><ProviderIcon provider={provider} /></span>
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-medium text-ink">{t(PROVIDER_LABEL_KEYS[provider])}</h3>
        {account !== undefined && <p className="text-xs wrap-break-word text-muted-text">{account.name}</p>}
        {account?.handle !== undefined && account.handle !== account.name && (
          <p className="text-xs wrap-break-word text-muted-text">{account.handle}</p>
        )}
      </div>
      {link !== undefined && (
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          title={openLabel}
          className="flex min-h-8 shrink-0 items-center text-muted-text after:absolute after:inset-0 after:rounded-lg"
        >
          <span className="sr-only">{openLabel}</span>
          <ArrowUpRight aria-hidden className="size-4" />
        </a>
      )}
    </div>
  );
}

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
    <DetailDisclosure
      label={t('posts.accountsLabel')}
      testId="post-accounts"
      aside={groups.map((group) => (
        <span key={group.provider} aria-hidden className="flex [&_svg]:size-4"><ProviderIcon provider={group.provider} /></span>
      ))}
    >
      <div>
        {groups.map((group) => {
          const { byAccount, loose } = linksFor(group, publishLinks);
          return (
            <div key={group.provider} role="group" aria-label={t(PROVIDER_LABEL_KEYS[group.provider])}>
              {group.accounts.map((account) => (
                <AccountRow key={account.id} provider={group.provider} account={account} link={byAccount.get(account.id)} />
              ))}
              {loose.map((link) => <AccountRow key={link.url} provider={group.provider} link={link} />)}
            </div>
          );
        })}
      </div>
    </DetailDisclosure>
  );
}
