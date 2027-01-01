import type { ReactElement } from 'react';
import { useI18n } from '@/lib/i18n/provider';

interface RevokeAccessOptionProps {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}

export function RevokeAccessOption({ checked, disabled, onChange }: RevokeAccessOptionProps): ReactElement {
  const { t } = useI18n();
  return (
    <div className="rounded-xl bg-sunken px-4 py-3">
      <p className="text-sm leading-6 text-ink-soft">{t('account.revokeAccessHint')}</p>
      <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="size-4 shrink-0 accent-ink"
        />
        {t('account.revokeAccessOption')}
      </label>
    </div>
  );
}
