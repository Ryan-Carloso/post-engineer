'use client';

import { createContext, type ReactNode, type Ref } from 'react';
import { X } from 'lucide-react';
import { ProviderIcon } from '@/components/provider-icon';
import { Hint } from '@/components/motion/hint';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PROVIDER_LABELS } from '@/lib/account-options';
import type { AccountProvider } from '@/lib/providers/registry';
import { useI18n } from '@/lib/i18n/provider';
import { TrashIcon } from '@/lib/ui';
import { cn } from '@/lib/utils';

export const AccountTileContext = createContext<{ removeLabel: string | null } | null>(null);

interface AccountTileProps {
  type: AccountProvider;
  label: string;
  error: boolean;
  removeLabel: string | null;
  onRemove?: () => void;
  onReconnect?: () => void;
  cardRef: Ref<HTMLElement>;
  labelRef: Ref<HTMLParagraphElement>;
}

export function AccountTile({ type, label, error, removeLabel, onRemove, onReconnect, cardRef, labelRef }: AccountTileProps): ReactNode {
  const { t } = useI18n();
  const actionLabel = removeLabel ?? t('accounts.disconnect');
  return (
    <Card
      padding="none"
      ref={cardRef}
      data-testid="account-card"
      className={cn('flex min-h-16 items-center gap-3 rounded-xl bg-sunken py-1.5 pr-1.5 pl-4 shadow-none', error ? 'border-destructive' : 'border-sunken')}
    >
      <ProviderIcon provider={type} />
      <div className="min-w-0 flex-1 leading-tight">
        <h3 className="truncate text-sm font-semibold text-ink">{PROVIDER_LABELS[type]}</h3>
        <p ref={labelRef} title={label} data-ui-diff-mask="" className="mt-0.5 truncate text-sm text-muted-text">{label}</p>
        {error ? <p className="mt-0.5 text-xs text-destructive">{t('accounts.tokenInvalid')}</p> : null}
        {error && onReconnect !== undefined ? (
          <Button
            variant="ghost"
            type="button"
            size="sm"
            data-testid={`${type}-reconnect-button`}
            className="mt-1.5 bg-destructive-soft text-destructive hover:bg-destructive hover:text-destructive-foreground"
            onClick={onReconnect}
          >
            {t('accounts.reconnect')}
          </Button>
        ) : null}
      </div>
      {onRemove === undefined || (error && removeLabel === null) ? null : (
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
