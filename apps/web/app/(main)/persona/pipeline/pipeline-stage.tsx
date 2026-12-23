'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { PipelineSavedChip } from './pipeline-saved-chip';

const PIPELINE_STAGE_CSS = `
[data-testid="pipeline-stage"] {
  background-color: var(--surface);
  background-repeat: no-repeat;
}
[data-testid="pipeline-stage"] .react-flow__pane,
[data-testid="pipeline-stage"] .react-flow__renderer {
  background: transparent;
}
[data-testid="pipeline-stage"] .react-flow__handle {
  width: 9px;
  height: 9px;
  border: 1.5px solid var(--ring);
  border-radius: 2px;
  background: var(--sunken);
  rotate: 45deg;
}
[data-testid="pipeline-stage"] .react-flow__node {
  cursor: grab;
}
[data-testid="pipeline-stage"] .react-flow__edge-path {
  stroke-linecap: round;
}
[data-testid="pipeline-stage"] .react-flow__attribution {
  display: none;
}
[data-testid="pipeline-stage"] .react-flow__edgelabel-renderer {
  z-index: 30 !important;
}
body:has([data-testid="pipeline-stage"][data-fullscreen="true"]) .z-50 {
  z-index: 120 !important;
}
`;

interface PipelineStageProps {
  versionLabel: string;
  saved: boolean;
  savedAt: number | null;
  savedLabel: (seconds: number) => string;
  savedMessage: string;
  saveError: string | null;
  validationOk: boolean;
  validationMessage: string;
  saveLabel: string;
  savingLabel: string;
  pending: boolean;
  onSave: () => void;
  fullscreenLabel: string;
  exitFullscreenLabel: string;
  addMenu: ReactNode;
  children: ReactNode;
}

export function PipelineStage({
  versionLabel,
  saved,
  savedAt,
  savedLabel,
  savedMessage,
  saveError,
  validationOk,
  validationMessage,
  saveLabel,
  savingLabel,
  pending,
  onSave,
  fullscreenLabel,
  exitFullscreenLabel,
  addMenu,
  children,
}: PipelineStageProps) {
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!fullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [fullscreen]);

  const fullscreenActionLabel = fullscreen ? exitFullscreenLabel : fullscreenLabel;

  return (
    <div
      data-testid="pipeline-stage"
      data-fullscreen={fullscreen ? 'true' : 'false'}
      className={cn(
        'relative overflow-hidden text-foreground',
        fullscreen
          ? 'fixed inset-0 z-80 h-dvh w-screen rounded-none'
          : 'h-[clamp(560px,calc(100dvh-220px),920px)] rounded-none border-0 shadow-none',
      )}
    >
      <style>{PIPELINE_STAGE_CSS}</style>
      <div className="absolute inset-0">{children}</div>
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 bg-surface/95 px-4 pt-3 pb-8 sm:px-5">
        <div className="pointer-events-auto">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              {addMenu}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-1 text-xxs text-muted-text">
                <span aria-hidden className={cn('size-1.5 rounded-full', saved ? 'bg-success' : 'bg-warning')} />
                <span data-testid="pipeline-version">{versionLabel}</span>
              </span>
              {saved && savedAt !== null ? <PipelineSavedChip key={savedAt} savedAt={savedAt} label={savedLabel} /> : null}
              <p
                role="status"
                data-testid="pipeline-validation"
                title={validationMessage}
                className={cn('whitespace-nowrap text-xs', validationOk ? 'text-faint' : 'text-destructive')}
              >
                {validationMessage}
              </p>
              {saved ? (
                <p role="status" data-testid="pipeline-saved" className="text-xs font-medium text-success">
                  {savedMessage}
                </p>
              ) : null}
              {saveError !== null ? (
                <p role="alert" className="whitespace-nowrap text-xs text-destructive">{saveError}</p>
              ) : null}
              <Button
                type="button"
                size="sm"
                data-testid="pipeline-save"
                disabled={!validationOk || pending}
                onClick={onSave}
                className="min-h-8 rounded-full px-4 text-xs"
              >
                {pending ? savingLabel : saveLabel}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-pressed={fullscreen}
                aria-label={fullscreenActionLabel}
                title={fullscreenActionLabel}
                data-testid="pipeline-fullscreen-toggle"
                onClick={() => setFullscreen((current) => !current)}
                className="size-8 min-h-8 rounded-full border-border bg-popover/80 text-muted-text hover:border-ring hover:bg-secondary hover:text-foreground"
              >
                {fullscreen ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}
              </Button>
            </div>
          </div>
        </div>
      </header>
    </div>
  );
}
