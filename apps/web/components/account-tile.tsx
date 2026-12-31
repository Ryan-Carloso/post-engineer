'use client';

import { createContext, type ReactNode, type Ref } from 'react';
import { X } from 'lucide-react';
import { ProviderIcon } from '@/components/provider-icon';
import { Hint } from '@/components/motion/hint';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PROVIDER_LABELS } from '@/lib/account-options';
import type { AccountProvider } from '@/lib/providers/registry';
import { useI18n } from '@/lib/i18n/provider';
import { TrashIcon } from '@/lib/ui';
import { cn } from '@/lib/utils';

export const AccountTileContext = createContext<{ removeLabel: string | null } | null>(null);

export const ACCOUNT_GRID_CLASS = 'grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3';

export interface AccountTileAction {
  label: string;
  icon: ReactNode;
  attention: boolean;
  onClick: () => void;
}

interface AccountTileProps {
  type: AccountProvider;
  label: string;
  error: boolean;
  notice?: string;
  removeLabel: string | null;
  onRemove?: () => void;
  onReconnect?: () => void;
  action?: AccountTileAction;
  cardRef: Ref<HTMLElement>;
  labelRef: Ref<HTMLParagraphElement>;
}

export function AccountTile({ type, label, error, notice, removeLabel, onRemove, onReconnect, action, cardRef, labelRef }: AccountTileProps): ReactNode {
  const { t } = useI18n();
  const canReconnect = error && onReconnect !== undefined;
  const actionLabel = removeLabel ?? t('accounts.disconnect');
  return (
    <Card
      padding="none"
      ref={cardRef}
      data-testid="account-card"
      className={cn('flex h-16 items-center gap-3 rounded-xl bg-sunken pr-1.5 pl-4 shadow-none', error ? 'border-destructive' : 'border-sunken')}
    >
      <ProviderIcon provider={type} />
      <div className="min-w-0 flex-1 leading-tight">
        <h3 className="truncate text-sm font-semibold text-ink">{PROVIDER_LABELS[type]}</h3>
        <p ref={labelRef} title={label} data-ui-diff-mask="" className="mt-0.5 truncate text-sm text-muted-text">{label}</p>
      </div>
      {notice === undefined ? null : (
        <Badge variant="warning" title={notice} data-testid="account-notice" className="shrink-0">
          <span aria-hidden>{t('accounts.paused')}</span>
          <span className="sr-only">{notice}</span>
        </Badge>
      )}
      {canReconnect ? (
        <Button
          variant="ghost"
          type="button"
          size="sm"
          title={t('accounts.tokenInvalid')}
          data-testid={`${type}-reconnect-button`}
          className="shrink-0 bg-destructive-soft text-destructive hover:bg-destructive-solid hover:text-destructive-foreground"
          onClick={onReconnect}
        >
          {t('accounts.reconnect')}
        </Button>
      ) : null}
      {action === undefined || error ? null : (
        <Hint label={action.label}>
          <Button
            variant="ghost"
            type="button"
            size="icon"
            data-testid={`${type}-action-button`}
            aria-label={action.label}
            className={cn('shrink-0', action.attention ? 'bg-warning-soft text-warning hover:bg-warning/15' : 'text-muted-text')}
            onClick={action.onClick}
          >
            {action.icon}
          </Button>
        </Hint>
      )}
      {onRemove === undefined || canReconnect ? null : (
        <Hint label={actionLabel}>
          <Button
            variant="ghost"
            type="button"
            size="icon"
            data-testid={`${type}-${removeLabel === null ? 'disconnect' : 'remove'}-button`}
            aria-label={actionLabel}
            className="shrink-0 text-muted-text hover:bg-destructive-soft hover:text-destructive"
            onClick={onRemove}
          >
            {removeLabel === null ? <TrashIcon /> : <X aria-hidden />}
          </Button>
        </Hint>
      )}
    </Card>
  );
}
