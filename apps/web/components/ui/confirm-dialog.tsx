'use client';

import { useRef, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { SpinnerIcon } from '@/lib/ui';
import { Button } from '@/components/ui/button';

type ConfirmDialogTone = 'default' | 'destructive';

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  body: string;
  detail?: ReactNode;
  tone?: ConfirmDialogTone;
  cancelLabel: string;
  confirmLabel: string;
  pending?: boolean;
}

export default function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  body,
  detail,
  tone = 'default',
  cancelLabel,
  confirmLabel,
  pending = false,
}: ConfirmDialogProps): ReactNode {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="animate-fade-in fixed inset-0 z-50 bg-scrim/60 backdrop-blur-sm" />
        <DialogPrimitive.Content
          data-testid="confirm-dialog"
          aria-label={title}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancelRef.current?.focus();
          }}
          className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-1/2 motion-dialog rounded-2xl bg-card p-6 shadow-xl"
        >
          <DialogPrimitive.Title className="text-lg font-bold tracking-tight text-ink">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-2 text-sm leading-5 text-muted-text">{body}</DialogPrimitive.Description>
          {detail === undefined ? null : (
            <p
              data-testid="confirm-dialog-detail"
              className="mt-4 flex items-center gap-2 truncate rounded-xl border border-line bg-surface px-3 py-2 text-sm font-semibold text-ink"
            >
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-emerald-500" />
              <span className="truncate">{detail}</span>
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button
              ref={cancelRef}
              type="button"
              variant="outline"
              data-testid="confirm-dialog-cancel"
              className="rounded-lg px-4 py-2 text-sm font-medium text-muted-text"
              disabled={pending}
              onClick={onClose}
            >
              {cancelLabel}
            </Button>
            <Button
              type="button"
              variant={tone === 'destructive' ? 'destructive' : 'default'}
              data-testid="confirm-dialog-confirm"
              className="gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
              disabled={pending}
              onClick={onConfirm}
            >
              {pending ? <span className="[&>svg]:size-4"><SpinnerIcon /></span> : null}
              {confirmLabel}
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
