'use client';

import { useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import Image from 'next/image';
import { reportAccountCardDisplay } from '@/lib/account-card-telemetry';
import type { AccountLabelOrigin } from '@/lib/account-display-diagnostics';
import { TrashIcon } from '@/lib/ui';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { AccountProvider } from '@/lib/providers/registry';
import { AccountTile, AccountTileContext, type AccountTileAction } from '@/components/account-tile';
import { Hint } from '@/components/motion/hint';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

export interface AccountCardProps {
  type: AccountProvider;
  name: string;
  email?: string;
  thumbnail?: string;
  customUrl?: string;
  handle?: string;
  storedDisplayName?: string;
  labelOrigin?: AccountLabelOrigin;
  onSelect?: () => void;
  selected?: boolean;
  compact?: boolean;
  showDisconnect?: boolean;
  onDisconnect?: () => void;
  error?: boolean;
  notice?: string;
  onReconnect?: () => void;
  tileAction?: AccountTileAction;
  fullName?: boolean;
}

const ACCOUNT_LABEL_MIN_WIDTH_PX = 88;

function nameInitials(name: string): string {
  const cleaned = name.trim().replace(/^@+/, '');
  return (cleaned.slice(0, 2) || '?').toUpperCase();
}

function cardBorderClass(selected: boolean, error: boolean): string {
  if (selected) return 'border-ink';
  if (error) return 'border-destructive';
  return 'border-line hover:border-muted-text hover:bg-surface';
}

function AccountCardAction({ type, error, showDisconnect, onDisconnect, onReconnect, reconnectLabel, disconnectLabel }: {
  type: AccountProvider;
  error: boolean;
  showDisconnect: boolean;
  onDisconnect?: () => void;
  onReconnect?: () => void;
  reconnectLabel: string;
  disconnectLabel: string;
}) {
  if (error) {
    if (!onReconnect) return null;
    return (
      <Button variant="ghost"
        type="button"
        data-testid={`${type}-reconnect-button`}
        aria-label={reconnectLabel}
        title={reconnectLabel}
        className="flex h-8 shrink-0 items-center rounded-lg border border-destructive/30 bg-destructive-soft px-2.5 text-xs font-semibold whitespace-nowrap text-destructive transition-colors hover:bg-destructive-solid hover:text-destructive-foreground"
        onClick={onReconnect}
      >
        {reconnectLabel}
      </Button>
    );
  }
  if (!showDisconnect || !onDisconnect) return null;
  return (
    <Hint label={disconnectLabel}>
      <Button variant="ghost"
        type="button"
        data-testid={`${type}-disconnect-button`}
        aria-label={disconnectLabel}
        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-faint transition-colors hover:bg-destructive-soft hover:text-destructive"
        onClick={onDisconnect}
      >
        <span className="[&>svg]:size-4"><TrashIcon /></span>
      </Button>
    </Hint>
  );
}

interface DisplayReportArgs {
  compact: boolean;
  type: AccountProvider;
  shownLabel: string;
  secondaryLabel: string | null;
  storedDisplayName?: string | null;
  thumbnail?: string;
  thumbnailFailed: boolean;
  labelOrigin?: AccountLabelOrigin;
  labelRef: RefObject<HTMLHeadingElement | null>;
  secondaryRef: RefObject<HTMLParagraphElement | null>;
  cardRef: RefObject<HTMLElement | null>;
}

function useAccountCardDisplayReport(args: DisplayReportArgs): void {
  const { compact, type, shownLabel, secondaryLabel, storedDisplayName, thumbnail, thumbnailFailed, labelOrigin, labelRef, secondaryRef, cardRef } = args;
  useLayoutEffect(() => {
    if (compact) return;
    const publish = (): void => {
      reportAccountCardDisplay({
        provider: type,
        shownLabel,
        secondaryLabel,
        storedDisplayName,
        thumbnailUrl: thumbnail,
        thumbnailFailed,
        labelOrigin,
        compact: false,
        labelEl: labelRef.current,
        secondaryEl: secondaryRef.current,
        cardEl: cardRef.current,
      });
    };
    publish();
    const node = cardRef.current;
    if (node === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => publish());
    observer.observe(node);
    return () => observer.disconnect();
  }, [compact, type, shownLabel, secondaryLabel, storedDisplayName, thumbnail, thumbnailFailed, labelOrigin, labelRef, secondaryRef, cardRef]);
}

function CompactAccountCard({ type, name, handle, thumbnail, selected, onSelect }: {
  type: AccountProvider;
  name: string;
  handle?: string;
  thumbnail?: string;
  selected: boolean;
  onSelect?: () => void;
}) {
  return (
    <label
      data-testid="account-card"
      data-ui-diff-mask=""
      title={handle || name}
      onClick={onSelect}
      className={cn(
        'relative block size-16 cursor-pointer overflow-hidden rounded-xl border bg-card transition-colors',
        selected
          ? 'border-accent ring-2 ring-accent/15'
          : 'border-line hover:border-muted-text',
      )}
    >
      <AccountAvatar name={handle || name} thumbnail={thumbnail} selected={selected} unoptimized={type === 'mastodon'} />
    </label>
  );
}

export default function AccountCard({
  type,
  name,
  email,
  thumbnail,
  customUrl,
  handle,
  storedDisplayName,
  labelOrigin,
  onSelect,
  selected = false,
  compact = false,
  showDisconnect = false,
  onDisconnect,
  error = false,
  notice,
  onReconnect,
  tileAction,
  fullName = false,
}: AccountCardProps) {
  const [failedThumbnail, setFailedThumbnail] = useState<string | null>(null);
  const thumbnailFailed = thumbnail !== undefined && failedThumbnail === thumbnail;
  const cardRef = useRef<HTMLElement>(null);
  const labelRef = useRef<HTMLHeadingElement>(null);
  const secondaryRef = useRef<HTMLParagraphElement>(null);

  const { t } = useI18n();
  const tile = useContext(AccountTileContext);
  const shownLabel = handle || name;
  const secondaryLabel = tile === null ? email || customUrl || null : null;

  useAccountCardDisplayReport({
    compact,
    type,
    shownLabel,
    secondaryLabel,
    storedDisplayName,
    thumbnail,
    thumbnailFailed,
    labelOrigin,
    labelRef,
    secondaryRef,
    cardRef,
  });

  if (tile !== null) {
    return (
      <AccountTile
        type={type}
        label={shownLabel}
        error={error}
        notice={notice}
        removeLabel={tile.removeLabel}
        onRemove={onDisconnect}
        onReconnect={onReconnect}
        action={tileAction}
        cardRef={cardRef}
        labelRef={labelRef}
      />
    );
  }

  if (compact) {
    return (
      <CompactAccountCard
        type={type}
        name={name}
        handle={handle}
        thumbnail={thumbnail}
        selected={selected}
        onSelect={onSelect}
      />
    );
  }

  let secondary = null;
  if (error) {
    secondary = <p ref={secondaryRef} data-ui-diff-mask="" className="mt-1 truncate text-xs text-destructive">{t('accounts.tokenInvalid')}</p>;
  } else if (secondaryLabel) {
    secondary = <p ref={secondaryRef} data-ui-diff-mask="" className="mt-1 truncate text-xs text-muted-text">{secondaryLabel}</p>;
  }

  const dotClass = error ? 'bg-destructive-solid' : 'bg-emerald-500';
  const dotLabel = error ? t('accounts.tokenInvalid') : t('accounts.connectedAccount');

  const body = (
    <div className="flex items-center gap-3">
      {thumbnail && !thumbnailFailed ? (
        <Image
          data-ui-diff-mask=""
          src={thumbnail}
          alt={handle || name}
          width={48}
          height={48}
          unoptimized={type === 'mastodon'}
          className="size-12 shrink-0 rounded-full object-cover ring-2 ring-card"
          onError={() => setFailedThumbnail(thumbnail ?? null)}
        />
      ) : (
        <span
          data-ui-diff-mask=""
          role="img"
          aria-label={handle || name}
          className="flex size-12 shrink-0 items-center justify-center rounded-full bg-sunken text-base font-bold text-muted-text"
        >
          {nameInitials(handle || name)}
        </span>
      )}
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center gap-2">
          <span role="img" className={cn('size-2 shrink-0 rounded-full', dotClass)} aria-label={dotLabel} />
          <AccountLabel label={shownLabel} fullName={fullName} labelRef={labelRef} />
        </div>
        {secondary}
      </div>

      {onSelect && !showDisconnect ? (
        <input
          type="checkbox"
          data-testid="account-card-select"
          aria-label={shownLabel}
          checked={selected}
          onChange={onSelect}
          className="size-4 shrink-0 accent-ink"
        />
      ) : null}

      <AccountCardAction type={type} error={error} showDisconnect={showDisconnect} onDisconnect={onDisconnect} onReconnect={onReconnect} reconnectLabel={t('accounts.reconnect')} disconnectLabel={t('accounts.disconnect')} />
    </div>
  );

  if (onSelect) {
    return (
      <label
        ref={(node) => { cardRef.current = node; }}
        data-testid="account-card"
        className={cn(
          'block cursor-pointer rounded-xl border bg-card p-4 transition-colors focus-within:ring-2 focus-within:ring-ink/15',
          cardBorderClass(selected, error),
        )}
      >
        {body}
      </label>
    );
  }

  return <Card padding="none" ref={(node) => { cardRef.current = node; }} data-testid="account-card" className={cn('rounded-xl p-4', error ? 'border-destructive' : 'border-line')}>{body}</Card>;
}

const AccountAvatar = ({
  name,
  thumbnail,
  selected,
  unoptimized = false,
}: {
  name: string;
  thumbnail?: string;
  selected: boolean;
  unoptimized?: boolean;
}) => {
  const [failedThumbnail, setFailedThumbnail] = useState<string | null>(null);
  const failed = thumbnail !== undefined && failedThumbnail === thumbnail;
  const initials = nameInitials(name);

  return !thumbnail || failed ? (
    <span
      role="img"
      aria-label={name}
      className={cn(
        'flex size-full items-center justify-center bg-brand-soft text-base font-bold text-brand',
        !selected && 'grayscale',
      )}
    >
      {initials}
    </span>
  ) : (
    <Image
      src={thumbnail}
      alt={name}
      width={100}
      height={100}
      unoptimized={unoptimized}
      onError={() => setFailedThumbnail(thumbnail ?? null)}
      className={cn('size-full scale-125 object-cover', !selected && 'grayscale')}
    />
  );
};

function AccountLabel({
  label,
  fullName,
  labelRef,
}: {
  label: string;
  fullName: boolean;
  labelRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const className = fullName ? 'text-sm font-semibold wrap-break-word text-ink' : 'truncate text-sm font-semibold text-ink';
  return (
    <h3
      data-ui-diff-mask=""
      ref={labelRef}
      title={label}
      style={fullName ? undefined : { minWidth: ACCOUNT_LABEL_MIN_WIDTH_PX }}
      className={className}
    >
      {label}
    </h3>
  );
}
