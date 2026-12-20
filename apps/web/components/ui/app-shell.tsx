'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/lib/i18n/provider';
import { AccountPanel, MobileProfileLink } from '@/components/ui/account-panel';
import { LegalLinks } from '@/components/ui/legal-links';
import VersionBadge from '@/components/ui/version-badge';
import AppLogo from '@/components/ui/app-logo';
import { BetaUsage } from '@/components/beta-usage';
import {
  AccountsIcon,
  CalendarIcon,
  ComposeIcon,
  KeyIcon,
  SparklesIcon,
} from '@/lib/ui';

interface NavItem {
  href: string;
  labelKey: 'nav.accounts' | 'nav.persona' | 'nav.posts' | 'nav.prompts' | 'nav.setup';
  hintKey: 'nav.accountsHint' | 'nav.personaHint' | 'nav.postsHint' | 'nav.promptsHint' | 'nav.setupHint';
  icon: () => React.JSX.Element;
}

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

const PIPELINE_ROUTE = /^\/personas\/[^/]+\/pipeline$/;

export function AppShell({ children, selfHosted = false }: { children: React.ReactNode; selfHosted?: boolean }) {
  const pathname = usePathname();
  const isPipeline = PIPELINE_ROUTE.test(pathname);
  return (
    <div data-app-shell={isPipeline ? 'pipeline' : undefined} className="flex h-dvh overflow-hidden bg-surface">
      <MainSidebar selfHosted={selfHosted} />
      <main className="min-w-0 flex-1 overflow-y-auto bg-surface">
        <MobileHeader />
        <div className={isPipeline ? 'w-full' : 'w-full px-4 pt-4 pb-20 sm:px-6 md:px-8 md:pt-8 md:pb-10 lg:px-10'}>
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

  const navItems: Array<NavItem> = [
    { href: '/posts', labelKey: 'nav.posts', hintKey: 'nav.postsHint', icon: CalendarIcon },
    { href: '/accounts', labelKey: 'nav.accounts', hintKey: 'nav.accountsHint', icon: AccountsIcon },
    { href: '/personas', labelKey: 'nav.persona', hintKey: 'nav.personaHint', icon: SparklesIcon },
    { href: '/prompts', labelKey: 'nav.prompts', hintKey: 'nav.promptsHint', icon: ComposeIcon },
    { href: '/recipes', labelKey: 'nav.setup', hintKey: 'nav.setupHint', icon: KeyIcon },
  ];

  return (
    <aside className="sticky top-0 hidden h-dvh w-[clamp(260px,22vw,320px)] shrink-0 flex-col overflow-hidden border-r border-hairline bg-card shadow-[8px_0_28px_rgba(20,32,51,0.03)] md:flex">
      <div
        data-testid="nav-brand"
        aria-label={t('nav.brand')}
        className="flex shrink-0 items-center gap-3 px-5 pt-6 pb-4 text-left lg:px-6"
      >
        <span className="shrink-0">
          <AppLogo size={40} className="shadow-[0_10px_24px_rgba(20,32,51,0.18)] lg:size-[44px]" />
        </span>
        <div className="hidden min-w-0 md:block">
          <p className="text-[19px] leading-tight font-bold tracking-[-0.03em] text-ink">{t('nav.brand')}</p>
          <p className="text-[13px] leading-snug text-muted-text lg:text-[14px]">{t('nav.brandSubtitle')}</p>
        </div>
      </div>

      <div data-sidebar-scroll className="flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <nav className="flex-1 space-y-1.5 px-3.5 py-4 lg:px-4 lg:py-6">
          {navItems.map((item) => (
            <SidebarTab
              key={item.href}
              item={item}
              isActive={isNavActive(item.href, pathname)}
            />
          ))}
        </nav>

        <div data-sidebar-footer className="shrink-0 border-t border-hairline bg-card px-4 py-3 lg:px-5">
          {selfHosted ? null : <div className="mb-3"><BetaUsage /></div>}
          <AccountPanel hideSidebarApiKeysRow compact />
          <div className="mt-3"><LegalLinks className="flex-wrap gap-x-3 gap-y-1 px-1" /></div>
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
      title={t(item.labelKey)}
      className={`group relative flex items-center gap-3 rounded-[20px] px-4 transition-colors lg:gap-4 lg:rounded-[20px] lg:px-5 ${
        isActive
          ? 'bg-brand-soft text-ink'
          : 'text-muted-text hover:bg-surface hover:text-ink'
      } py-2.5`}
    >
      <span className={`shrink-0 [&>svg]:size-6 lg:[&>svg]:size-7 ${isActive ? 'text-brand' : 'text-muted-text group-hover:text-ink'}`}>
        <Icon />
      </span>
      <span className="hidden min-w-0 text-[16px] leading-snug font-medium tracking-[-0.02em] md:block lg:text-[18px]">{t(item.labelKey)}</span>
    </Link>
  );
};

const MobileHeader = () => {
  const { t } = useI18n();
  return (
    <header data-testid="mobile-header" className="flex items-center border-b border-line bg-card/90 px-5 py-4 shadow-[0_2px_12px_rgba(13,43,69,0.04)] backdrop-blur md:hidden">
      <div className="flex min-w-0 items-center gap-2.5">
        <AppLogo size={28} className="rounded-lg" />
        <span className="truncate text-sm font-bold text-primary">{t('nav.brand')}</span>
        <VersionBadge />
      </div>
      <MobileProfileLink />
    </header>
  );
};

const MOBILE_TAB_CLASS = 'flex min-w-0 flex-1 flex-col items-center gap-0.5 px-1 text-center text-xs leading-tight';

const MobileNavigation = () => {
  const { t } = useI18n();
  const pathname = usePathname();

  const tabs: Array<{
    href: string;
    labelKey: NavItem['labelKey'];
    shortLabelKey?: 'nav.promptsShort' | 'nav.setupShort';
    icon: () => React.JSX.Element;
  }> = [
    { href: '/posts', labelKey: 'nav.posts', icon: CalendarIcon },
    { href: '/personas', labelKey: 'nav.persona', icon: SparklesIcon },
    { href: '/accounts', labelKey: 'nav.accounts', icon: AccountsIcon },
    { href: '/prompts', labelKey: 'nav.prompts', shortLabelKey: 'nav.promptsShort', icon: ComposeIcon },
    { href: '/recipes', labelKey: 'nav.setup', shortLabelKey: 'nav.setupShort', icon: KeyIcon },
  ];

  return (
    <nav aria-label={t('nav.primaryNavigation')} className="fixed inset-x-0 bottom-0 z-30 flex items-start justify-around border-t border-line bg-card/95 px-1 pt-2 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const isActive = isNavActive(tab.href, pathname);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={isActive ? 'page' : undefined}
            className={`${MOBILE_TAB_CLASS} ${isActive ? 'font-semibold text-primary' : 'text-muted-text'}`}
          >
            <span className="[&>svg]:size-5">
              <Icon />
            </span>
            <span className="whitespace-nowrap">{t(tab.shortLabelKey ?? tab.labelKey)}</span>
          </Link>
        );
      })}
    </nav>
  );
};
