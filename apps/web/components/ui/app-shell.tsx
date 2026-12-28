'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bot, House, Plus, Share2, type LucideIcon } from 'lucide-react';
import { useAccessQuery } from '@/lib/access-query';
import { useI18n } from '@/lib/i18n/provider';
import { AccountMenu } from '@/components/ui/account-menu';
import { NotificationsPanel } from '@/app/(main)/posts/notifications-panel';
import { Button } from '@/components/ui/button';
import { SlidingHighlight } from '@/components/motion/sliding-highlight';
import AppLogo from '@/components/ui/app-logo';
import { cn } from '@/lib/utils';

interface NavItem {
  href: string;
  labelKey: 'nav.home' | 'nav.channels' | 'nav.agent';
  icon: LucideIcon;
  routes: readonly string[];
}

const NAV_ITEMS: readonly NavItem[] = [
  { href: '/posts', labelKey: 'nav.home', icon: House, routes: ['/posts'] },
  { href: '/personas', labelKey: 'nav.channels', icon: Share2, routes: ['/personas', '/persona', '/accounts'] },
  { href: '/recipes', labelKey: 'nav.agent', icon: Bot, routes: ['/recipes'] },
];

const NEW_POST_HREF = '/posts/new';
const CALENDAR_HREF = '/posts';

function pageWidthClass(pathname: string): string {
  return pathname === CALENDAR_HREF ? 'max-w-7xl' : 'max-w-5xl';
}

function isNavActive(item: NavItem, pathname: string): boolean {
  return item.routes.some((route) => pathname === route || pathname.startsWith(`${route}/`));
}

export function AppShell({ children, selfHosted = false }: { children: React.ReactNode; selfHosted?: boolean }) {
  useAccessQuery({ enabled: !selfHosted });
  const pathname = usePathname();
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-surface">
      <main className="min-w-0 flex-1 overflow-y-auto">
        <TopBar selfHosted={selfHosted} />
        <div className={cn('mx-auto w-full px-4 pt-6 pb-32 sm:px-6 md:pt-12 md:pb-20', pageWidthClass(pathname))}>{children}</div>
      </main>
      <MobileDock />
    </div>
  );
}

function TopBar({ selfHosted }: { selfHosted: boolean }) {
  const { t } = useI18n();
  const pathname = usePathname();
  return (
    <header data-testid="top-bar" className="sticky top-0 z-30 bg-surface/85 backdrop-blur">
      <div className={cn('mx-auto grid h-16 w-full grid-cols-[1fr_auto] items-center gap-4 px-4 sm:px-6 md:grid-cols-[1fr_auto_1fr]', pageWidthClass(pathname))}>
        <Link href="/posts" data-testid="nav-brand" className="flex min-w-0 items-center gap-2.5 justify-self-start">
          <AppLogo size={30} className="rounded-lg" />
          <span className="truncate text-base font-semibold tracking-tight text-ink">{t('nav.brand')}</span>
        </Link>
        <nav aria-label={t('nav.primaryNavigation')} className="relative hidden rounded-full bg-sunken p-1 md:flex">
          <SlidingHighlight activeSelector="[aria-current='page']" className="rounded-full bg-card shadow-sm" />
          {NAV_ITEMS.map((item) => {
            const active = isNavActive(item, pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-9 items-center rounded-full px-5 text-sm font-medium transition-colors',
                  active ? 'text-ink' : 'text-muted-text hover:text-ink',
                )}
              >
                {t(item.labelKey)}
              </Link>
            );
          })}
        </nav>
        <div className="flex items-center gap-3 justify-self-end">
          {pathname !== NEW_POST_HREF && <Button asChild size="sm" className="hidden rounded-full px-4 md:inline-flex" data-testid="nav-new-post">
            <Link href={NEW_POST_HREF}>
              <Plus aria-hidden />
              {t('posts.newPostAction')}
            </Link>
          </Button>}
          <NotificationsPanel />
          <AccountMenu selfHosted={selfHosted} />
        </div>
      </div>
    </header>
  );
}

function MobileDock() {
  const { t } = useI18n();
  const pathname = usePathname();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex items-center justify-center gap-2 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:hidden">
      <nav
        aria-label={t('nav.primaryNavigation')}
        data-testid="mobile-dock"
        className="pointer-events-auto relative flex rounded-full border border-line bg-card p-1 shadow-lg"
      >
        <SlidingHighlight activeSelector="[aria-current='page']" className="rounded-full bg-sunken" />
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isNavActive(item, pathname);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex h-12 min-w-20 flex-col items-center justify-center gap-0.5 rounded-full px-3 text-xs font-medium transition-colors',
                active ? 'text-ink' : 'text-muted-text',
              )}
            >
              <Icon aria-hidden className="size-5" />
              {t(item.labelKey)}
            </Link>
          );
        })}
      </nav>
      {pathname !== NEW_POST_HREF && <Button asChild className="pointer-events-auto size-14 shrink-0 rounded-full p-0 shadow-lg [&_svg]:size-6">
        <Link href={NEW_POST_HREF} aria-label={t('posts.newPostAction')}>
          <Plus aria-hidden />
        </Link>
      </Button>}
    </div>
  );
}
