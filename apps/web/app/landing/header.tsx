'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import AppLogo from '@/components/ui/app-logo';
import { Button } from '@/components/ui/button';
import { useSignedIn } from '@/hooks/use-signed-in';
import { useI18n } from '@/lib/i18n/provider';
import ThemeSwitcher from '@/components/theme-switcher';
import { LocaleSwitcher } from '@/components/ui/locale-switcher';
import { LandingDocumentTitle } from './document-title';

const NAV_KEYS = ['navHow', 'navFeatures', 'navCompare', 'navPricing', 'navFaq'] as const;
const NAV_HREFS = ['#how', '#features', '#compare', '#pricing', '#faq'] as const;

export function LandingHeader(): ReactNode {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  const [menuOpen, setMenuOpen] = useState(false);
  const links = NAV_KEYS.map((key, index) => ({
    href: NAV_HREFS[index],
    label: t(`landing.${key}`),
  }));
  return (
    <header className="sticky top-0 z-30 border-b border-hairline bg-card/90 backdrop-blur">
      <LandingDocumentTitle />
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:px-5 md:h-20">
        <Link
          href="/landing"
          onClick={() => setMenuOpen(false)}
          className="flex shrink-0 items-center gap-2"
        >
          <AppLogo size={36} className="rounded-xl" />
          <span className="truncate text-lg font-bold tracking-tight text-ink">
            PostEngineer
          </span>
        </Link>
        <nav data-testid="landing-desktop-nav" className="hidden items-center gap-3 lg:flex xl:gap-4">
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="inline-flex items-center text-sm font-medium whitespace-nowrap text-ink-soft transition-colors hover:text-ink"
            >
              {link.label}
            </a>
          ))}
        </nav>
        <div data-testid="landing-desktop-actions" className="hidden items-center gap-2 lg:flex">
          <LocaleSwitcher />
          <span className="hidden xl:block">
            <ThemeSwitcher className="p-0.5" />
          </span>
          {signedIn ? (
            <Link
              href="/"
              className="inline-flex items-center rounded-xl bg-brand px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-white shadow-[0_6px_16px_rgba(255,84,76,0.25)] transition-colors hover:bg-brand-hover"
            >
              {t('landing.openDashboard')}
            </Link>
          ) : (
            <>
              <Link
                href="/login"
                className="inline-flex items-center rounded-xl bg-card px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-ink shadow-[0_1px_3px_rgba(20,32,51,0.08)] ring-1 ring-hairline transition-colors hover:bg-surface"
              >
                {t('landing.signIn')}
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center rounded-xl bg-brand px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-white shadow-[0_6px_16px_rgba(255,84,76,0.25)] transition-colors hover:bg-brand-hover"
              >
                {t('landing.cta')}
              </Link>
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 lg:hidden">
          <Link
            href={signedIn ? '/' : '/login'}
            className="inline-flex items-center rounded-xl bg-brand px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-white shadow-[0_6px_16px_rgba(255,84,76,0.25)] transition-colors hover:bg-brand-hover"
          >
            {signedIn ? t('landing.openDashboard') : t('landing.cta')}
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            data-testid="landing-mobile-menu-button"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? t('landing.menuClose') : t('landing.menuOpen')}
            onClick={() => setMenuOpen((open) => !open)}
            className="size-9 min-h-9 rounded-xl text-ink ring-1 ring-hairline hover:bg-surface"
          >
            {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </Button>
        </div>
      </div>
      {menuOpen && (
        <div data-testid="landing-mobile-menu" className="border-t border-hairline bg-card lg:hidden">
          <nav className="mx-auto flex max-w-6xl flex-col px-4 sm:px-5">
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMenuOpen(false)}
                className="flex items-center border-b border-sunken py-3 text-sm font-medium text-ink-soft last:border-0"
              >
                {link.label}
              </a>
            ))}
          </nav>
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 pt-1 pb-5 sm:px-5">
            <div className="flex items-center gap-2">
              <LocaleSwitcher />
              <ThemeSwitcher className="p-0.5" />
            </div>
            <Link
              href={signedIn ? '/' : '/login'}
              onClick={() => setMenuOpen(false)}
              className="inline-flex items-center rounded-xl bg-card px-4 py-2 text-sm font-semibold whitespace-nowrap text-ink shadow-[0_1px_3px_rgba(20,32,51,0.08)] ring-1 ring-hairline"
            >
              {signedIn ? t('landing.openDashboard') : t('landing.signIn')}
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
