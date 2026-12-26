'use client';

import type { ReactNode } from 'react';
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle } from '@ui-sdk/react/drawer';
import { X } from 'lucide-react';
import { useRubberBand } from '@/hooks/use-rubber-band';

export interface SidePanelProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  closeLabel: string;
  children: ReactNode;
}

export function SidePanel({ open, onClose, title, description, closeLabel, children }: SidePanelProps): ReactNode {
  const rubberBandRef = useRubberBand();
  return (
    <Drawer
      side="right"
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DrawerBackdrop className="fixed inset-0 z-50 bg-scrim/60 backdrop-blur-sm" />
      <DrawerContent
        initialFocus="content"
        className="z-50 flex h-full w-[min(30rem,100vw)] flex-col border-l border-line bg-card shadow-xl outline-none"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <DrawerTitle className="text-base font-bold tracking-tight text-primary">{title}</DrawerTitle>
            {description !== undefined && (
              <DrawerDescription className="mt-0.5 text-sm font-semibold text-muted-foreground">{description}</DrawerDescription>
            )}
          </div>
          <DrawerClose
            aria-label={closeLabel}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-md text-ink transition-colors hover:bg-sunken focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X className="size-5" aria-hidden />
          </DrawerClose>
        </div>
        <div ref={rubberBandRef} data-side-panel-body className="min-h-0 flex-1 overflow-y-auto overscroll-none p-4">
          <div>{children}</div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
