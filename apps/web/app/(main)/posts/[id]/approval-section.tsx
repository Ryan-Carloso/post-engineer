'use client';

import { Check, TriangleAlert } from 'lucide-react';
import { InlineFieldError } from '@/components/ui/form-field';
import { useApproveSlotMutation } from '@/lib/api-approval';
import { approveFailureKey } from '@/lib/approval-approve-error';
import { isSlotExpired } from '@/lib/approval-queue';
import type { ScheduledSlot, SlotDetailPayload } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/provider';

export const ApprovalSection = ({
  slot,
  publishMode,
}: {
  slot: ScheduledSlot;
  publishMode: SlotDetailPayload['schedule']['publishMode'];
}) => {
  const { t } = useI18n();
  const approve = useApproveSlotMutation();
  if (slot.status !== 'awaiting_approval') return null;

  const expired = publishMode === 'asap' ? false : isSlotExpired(slot);

  return (
    <section
      aria-label={t('posts.approvalTitle')}
      data-testid="detail-approval"
      className="mt-6 rounded-2xl border border-warning bg-warning-soft p-4"
    >
      <h2 className="text-sm font-semibold text-primary">{t('posts.approvalTitle')}</h2>
      {expired && (
        <p data-testid="detail-approval-expired" className="mt-2 flex items-center gap-1.5 text-sm text-warning">
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          {t('posts.approvalExpired')}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          data-testid="detail-approve"
          onClick={() => approve.mutate(slot.id)}
          disabled={approve.isPending || expired}
        >
          <Check className="size-4" aria-hidden />
          {t('posts.approvalApprove')}
        </Button>
      </div>
      {approve.isError && (
        <InlineFieldError data-testid="detail-approval-error" message={t(approveFailureKey(approve.error, 'detail'))} />
      )}
    </section>
  );
};
