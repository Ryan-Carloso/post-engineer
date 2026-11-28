'use client';

import type { ReactNode } from 'react';
import { RadioCardGroup } from '@/components/ui/radio-group';
import type { ApprovalMode } from '@/lib/api-keys';
import { useI18n } from '@/lib/i18n/provider';

export default function ApiKeyModeFieldset({
  name,
  value,
  onChange,
  disabled,
}: {
  name: string;
  value: ApprovalMode;
  onChange: (mode: ApprovalMode) => void;
  disabled: boolean;
}): ReactNode {
  const { t } = useI18n();
  return (
    <fieldset disabled={disabled}>
      <legend className="block text-xs font-medium text-ink-soft">{t('apiKeys.modeLabel')}</legend>
      <RadioCardGroup<ApprovalMode>
        name={name}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        aria-label={t('apiKeys.modeLabel')}
        className="mt-2 sm:grid-cols-2"
        options={[
          { value: 'yolo', label: t('apiKeys.modeYolo'), hint: t('apiKeys.modeYoloHint'), testId: `${name}-yolo` },
          {
            value: 'approval',
            label: t('apiKeys.modeApproval'),
            hint: t('apiKeys.modeApprovalHint'),
            testId: `${name}-approval`,
          },
        ]}
      />
    </fieldset>
  );
}
