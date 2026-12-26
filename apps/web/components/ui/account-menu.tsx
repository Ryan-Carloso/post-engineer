'use client';

import Link from 'next/link';
import { useState } from 'react';
import { BetaUsage } from '@/components/beta-usage';
import ThemeSwitcher from '@/components/theme-switcher';
import { AvatarCircle, SignOutButton, getUserDisplay } from '@/components/ui/account-panel';
import { Button } from '@/components/ui/button';
import { CommunityLinks } from '@/components/ui/community-links';
import { LegalLinks } from '@/components/ui/legal-links';
import { LocaleSwitcher } from '@/components/ui/locale-switcher';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useMounted } from '@/hooks/use-mounted';
import { useSessionQuery } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';

export function AccountMenu({ selfHosted = false }: { selfHosted?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const mounted = useMounted();
  const user = useSessionQuery().data;
  if (!user || !mounted) return null;
  const { avatarUrl, userName } = getUserDisplay(user.user_metadata);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          aria-label={t('account.menu')}
          data-testid="account-menu-trigger"
          data-ui-diff-mask=""
          className="size-10 shrink-0 rounded-full p-0 hover:bg-sunken"
        >
          <AvatarCircle avatarUrl={avatarUrl} userName={userName} className="size-9 text-sm" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={8} className="w-72 space-y-3 rounded-2xl p-3" data-testid="account-menu">
        <p className="truncate px-3 pt-1 text-sm font-semibold text-ink">{userName ?? t('account.unnamed')}</p>
        {selfHosted ? null : <BetaUsage />}
        <div className="flex items-center justify-between gap-2 border-t border-hairline pt-3">
          <LocaleSwitcher />
          <ThemeSwitcher />
        </div>
        <div className="border-t border-hairline pt-2">
          <Link
            href="/account"
            data-testid="profile-user-link"
            onClick={() => setOpen(false)}
            className="flex min-h-10 items-center rounded-lg px-3 text-sm font-medium text-ink hover:bg-sunken"
          >
            {t('nav.profile')}
          </Link>
          <SignOutButton />
        </div>
        <CommunityLinks className="border-t border-hairline pt-3" />
        <LegalLinks className="flex-wrap gap-x-3 gap-y-1 border-t border-hairline px-1 pt-3" />
      </PopoverContent>
    </Popover>
  );
}
