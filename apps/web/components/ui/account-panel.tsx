'use client';

import ThemeSwitcher from '@/components/theme-switcher';
import { InlineFieldError } from '@/components/ui/form-field';
import { ModalShell } from '@/components/ui/modal-shell';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LogOut, MonitorSmartphone } from 'lucide-react';
import { useSessionQuery } from '@/lib/api';
import { useMounted } from '@/hooks/use-mounted';
import { useI18n } from '@/lib/i18n/provider';
import { LocaleSwitcher } from '@/components/ui/locale-switcher';
import VersionBadge from '@/components/ui/version-badge';
import { shouldSendTelemetry } from '@/lib/posthog-config';
import { ProfileIcon } from '@/lib/ui';
import posthog from 'posthog-js';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CommunityLinks } from '@/components/ui/community-links';
import { LegalLinks } from '@/components/ui/legal-links';

function resetBrowserIdentity(): void {
  if (!shouldSendTelemetry()) return;
  try {
    posthog.reset();
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.name : 'unknown error';
    console.warn(`[posthog] failed to reset the browser identity (${detail})`);
  }
}

interface UserDisplay {
  avatarUrl?: string;
  userName?: string;
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

export function getUserDisplay(metadata: unknown): UserDisplay {
  if (typeof metadata !== 'object' || metadata === null) {
    return {};
  }
  const m = metadata as Record<string, unknown>;
  const avatarUrl = typeof m.avatar_url === 'string' ? m.avatar_url : undefined;
  const userName = firstString(m, ['name', 'user_name', 'provider_id']);
  return { avatarUrl, userName };
}

function MobileProfileContent({ avatarUrl, userName }: { avatarUrl?: string; userName?: string }): React.ReactElement {
  if (avatarUrl) {
    return <Image src={avatarUrl} alt={userName || 'User'} width={36} height={36} className="size-full object-cover" />;
  }
  if (userName) return <span className="text-sm font-semibold">{userName.charAt(0).toUpperCase()}</span>;
  return <ProfileIcon />;
}

export function AvatarCircle({
  avatarUrl,
  userName,
  className,
}: {
  avatarUrl?: string;
  userName?: string;
  className: string;
}) {
  if (avatarUrl) {
    return (
      <div className={`relative shrink-0 overflow-hidden rounded-full bg-sunken ring-2 ring-card ${className}`}>
        <Image
          src={avatarUrl}
          alt={userName || 'User'}
          fill
          sizes="48px"
          className="object-cover"
        />
      </div>
    );
  }
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-full bg-sunken font-semibold text-muted-text ring-2 ring-card ${className}`}
    >
      {userName?.charAt(0).toUpperCase() || 'U'}
    </div>
  );
}

export function SignOutButton() {
  const router = useRouter();
  const { t } = useI18n();

  const handleSignOut = async () => {
    const { createSupabaseClient } = await import('@/lib/supabase/client');
    const supabase = createSupabaseClient();
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error === null || error === undefined) resetBrowserIdentity();
    router.push('/login');
  };

  return (
    <Button
      variant="ghost"
      type="button"
      onClick={handleSignOut}
      title={t('nav.signOut')}
      className="min-h-10 w-full justify-start gap-2.5 rounded-lg px-3 text-sm font-medium text-ink hover:bg-sunken"
    >
      <LogOut aria-hidden />
      {t('nav.signOut')}
    </Button>
  );
}

function SignOutAllButton() {
  const router = useRouter();
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirming) cancelButtonRef.current?.focus();
  }, [confirming]);

  const handleConfirm = async () => {
    setPending(true);
    setFailed(false);
    try {
      const { createSupabaseClient } = await import('@/lib/supabase/client');
      const supabase = createSupabaseClient();
      const { error } = await supabase.auth.signOut({ scope: 'global' });
      if (error) {
        setFailed(true);
        return;
      }
      resetBrowserIdentity();
      setConfirming(false);
      router.push('/login');
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        onClick={() => {
          setFailed(false);
          setConfirming(true);
        }}
        title={t('account.signOutAllDevices')}
        data-testid="sign-out-all-button"
        className="min-h-10 w-full justify-start gap-2.5 rounded-lg px-3 text-sm font-medium text-ink hover:bg-sunken"
      >
        <MonitorSmartphone aria-hidden />
        {t('account.signOutAllDevices')}
      </Button>
      {confirming && (
        <ModalShell
          role="alertdialog"
          aria-labelledby="sign-out-all-title"
          aria-describedby="sign-out-all-desc"
          data-testid="sign-out-all-dialog"
          onEscapeClose={pending ? undefined : () => setConfirming(false)}
          className="max-w-md"
        >
          <h2 id="sign-out-all-title" className="text-lg font-semibold text-ink">
            {t('account.signOutAllDevicesTitle')}
          </h2>
          <p id="sign-out-all-desc" className="mt-1 text-sm leading-6 text-muted-text">
            {t('account.signOutAllDevicesDesc')}
          </p>
          {failed && (
            <InlineFieldError className="mt-3" data-testid="sign-out-all-error" message={t('account.signOutAllDevicesError')} />
          )}
          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button
              ref={cancelButtonRef}
              type="button"
              variant="outline"
              onClick={() => setConfirming(false)}
              disabled={pending}
              data-testid="sign-out-all-cancel"
              className="min-h-11 rounded-lg px-5 py-2.5 text-sm font-semibold text-ink-soft"
            >
              {t('account.signOutAllDevicesCancel')}
            </Button>
            <Button
              type="button"
              onClick={handleConfirm}
              disabled={pending}
              data-testid="sign-out-all-confirm"
              className="min-h-11 rounded-lg px-5 py-2.5 text-sm font-semibold"
            >
              {t('account.signOutAllDevicesConfirm')}
            </Button>
          </div>
        </ModalShell>
      )}
    </>
  );
}

export function MobileProfileLink() {
  const { t } = useI18n();
  const sessionQuery = useSessionQuery();
  const { avatarUrl, userName } = getUserDisplay(sessionQuery.data?.user_metadata);

  return (
    <Link
      href="/account"
      data-testid="mobile-profile-link"
      data-ui-diff-mask=""
      aria-label={t('nav.profile')}
      className="ml-auto flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-sunken text-muted-text ring-2 ring-card"
    >
      <MobileProfileContent avatarUrl={avatarUrl} userName={userName} />
    </Link>
  );
}

export function AccountPanel() {
  const { t } = useI18n();
  const sessionQuery = useSessionQuery();
  const mounted = useMounted();
  const user = sessionQuery.data;
  const { avatarUrl, userName } = getUserDisplay(user?.user_metadata);

  return (
    <div className="space-y-4">
      {user && mounted && (
        <Card data-testid="profile-user-card" data-ui-diff-mask="" padding="sm" className="flex items-center gap-3">
          <AvatarCircle avatarUrl={avatarUrl} userName={userName} className="size-12 text-base" />
          <p className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight text-ink">{userName ?? t('account.unnamed')}</p>
        </Card>
      )}
      <Card padding="none" className="divide-y divide-hairline px-4">
        <PreferenceRow label={t('account.language')}><LocaleSwitcher /></PreferenceRow>
        <PreferenceRow label={t('theme.label')}><ThemeSwitcher /></PreferenceRow>
        <PreferenceRow label={t('account.version')}><VersionBadge /></PreferenceRow>
      </Card>
      <Card padding="none" className="p-2">
        <CommunityLinks />
      </Card>
      {user && mounted && (
        <Card padding="none" className="p-2">
          <SignOutButton />
          <SignOutAllButton />
        </Card>
      )}
      <LegalLinks className="flex-wrap gap-x-4 gap-y-2 px-2" />
    </div>
  );
}

function PreferenceRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center justify-between gap-4 py-2">
      <span className="text-sm font-medium text-ink">{label}</span>
      {children}
    </div>
  );
}
