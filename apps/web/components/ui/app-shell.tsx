'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/lib/i18n/provider';
import { AccountMenu } from '@/components/ui/account-menu';
import { MobileProfileLink } from '@/components/ui/account-panel';
import { SlidingHighlight } from '@/components/motion/sliding-highlight';
import AppLogo from '@/components/ui/app-logo';
import { BetaUsage } from '@/components/beta-usage';
import {
  AccountsIcon,
  CalendarIcon,
  ComposeIcon,
  KeyIcon,
  ProfileIcon,
} from '@/lib/ui';
import { cn } from '@/lib/utils';

interface NavItem {
  href: string;
  labelKey: 'nav.accounts' | 'nav.persona' | 'nav.posts' | 'nav.prompts' | 'nav.setup';
  icon: () => React.JSX.Element;
}

const NAV_ITEMS: readonly NavItem[] = [
  { href: '/posts', labelKey: 'nav.posts', icon: CalendarIcon },
  { href: '/personas', labelKey: 'nav.persona', icon: ProfileIcon },
  { href: '/accounts', labelKey: 'nav.accounts', icon: AccountsIcon },
  { href: '/prompts', labelKey: 'nav.prompts', icon: ComposeIcon },
  { href: '/recipes', labelKey: 'nav.setup', icon: KeyIcon },
];

function onRoute(route: string, pathname: string): boolean {
  return pathname === route || pathname.startsWith(`${route}/`);
}

const PROMPT_DETAIL_ROUTE = /^\/recipes\/[^/]+$/;

function isNavActive(href: string, pathname: string): boolean {
  if (href === '/personas') return onRoute(href, pathname) || onRoute('/persona', pathname);
  if (href === '/prompts') return onRoute(href, pathname) || PROMPT_DETAIL_ROUTE.test(pathname);
  if (href === '/recipes') return pathname === '/recipes';
  return onRoute(href, pathname);
}

export function AppShell({ children, selfHosted = false }: { children: React.ReactNode; selfHosted?: boolean }) {
  return (
    <div className="flex h-dvh overflow-hidden bg-surface">
      <MainSidebar selfHosted={selfHosted} />
      <main className="min-w-0 flex-1 overflow-y-auto bg-surface">
        <MobileHeader />
        <div className="w-full px-4 pt-4 pb-20 sm:px-6 md:px-8 md:pt-8 md:pb-10 lg:px-10">
          {children}
        </div>
      </main>
      <MobileNavigation />
    </div>
  );
}

const MainSidebar = ({ selfHosted }: { selfHosted: boolean }) => {
  const pathname = usePathname();
  const { t } = useI18n();

  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col overflow-hidden border-r border-line bg-card md:flex">
      <div data-testid="nav-brand" className="flex shrink-0 items-center gap-2.5 px-5 pt-5 pb-3">
        <AppLogo size={32} className="rounded-lg" />
        <p className="text-base font-bold tracking-tight text-ink">{t('nav.brand')}</p>
      </div>

      <div data-sidebar-scroll className="flex min-h-0 flex-1 scrollbar-none flex-col overflow-y-auto">
        <nav className="relative flex-1 space-y-1 p-3">
          <SlidingHighlight activeSelector="[aria-current='page']" className="rounded-xl bg-brand-soft" />
          {NAV_ITEMS.map((item) => (
            <SidebarTab key={item.href} item={item} isActive={isNavActive(item.href, pathname)} />
          ))}
        </nav>

        <div data-sidebar-footer className="shrink-0 space-y-3 px-3 pb-3">
          {selfHosted ? null : <BetaUsage />}
          <AccountMenu />
        </div>
      </div>
    </aside>
  );
};

const SidebarTab = ({ item, isActive }: { item: NavItem; isActive: boolean }) => {
  const { t } = useI18n();
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'group relative flex min-h-11 items-center gap-3 rounded-xl px-3 text-base font-medium transition-colors',
        isActive ? 'text-ink' : 'text-muted-text hover:bg-sunken hover:text-ink',
      )}
    >
      <span className={cn('shrink-0 [&>svg]:size-5', isActive ? 'text-brand' : 'text-muted-text group-hover:text-ink')}>
        <Icon />
      </span>
      {t(item.labelKey)}
    </Link>
  );
};

const MobileHeader = () => {
  const { t } = useI18n();
  return (
    <header data-testid="mobile-header" className="flex items-center border-b border-line bg-card/90 px-4 py-2.5 backdrop-blur md:hidden">
      <div className="flex min-w-0 items-center gap-2.5">
        <AppLogo size={28} className="rounded-lg" />
        <span className="truncate text-sm font-bold text-primary">{t('nav.brand')}</span>
      </div>
      <MobileProfileLink />
    </header>
  );
};

const MOBILE_TAB_CLASS = 'flex min-w-0 flex-1 flex-col items-center gap-0.5 px-1 text-center text-xs leading-tight font-medium';

const MobileNavigation = () => {
  const { t } = useI18n();
  const pathname = usePathname();

  return (
    <nav aria-label={t('nav.primaryNavigation')} className="fixed inset-x-0 bottom-0 z-30 flex items-start justify-around border-t border-line bg-card/95 px-1 pt-2 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      {NAV_ITEMS.map((tab) => {
        const Icon = tab.icon;
        const isActive = isNavActive(tab.href, pathname);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={isActive ? 'page' : undefined}
            className={`${MOBILE_TAB_CLASS} ${isActive ? 'text-primary' : 'text-muted-text'}`}
          >
            <span className="[&>svg]:size-5">
              <Icon />
            </span>
            <span className="whitespace-nowrap">{t(tab.labelKey)}</span>
          </Link>
        );
      })}
    </nav>
  );
};
