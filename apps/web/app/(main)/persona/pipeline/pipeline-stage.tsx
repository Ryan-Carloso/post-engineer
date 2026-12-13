'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Maximize2, Minimize2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import { PipelinePalette, type PipelinePaletteItem } from './pipeline-palette';

export type PipelineViewMode = 'free' | 'grid';

const PIPELINE_STAGE_CSS = `
[data-testid="pipeline-stage"] {
  background-color: #070914;
  background-image:
    radial-gradient(900px 520px at 82% -8%, rgba(56, 88, 180, 0.24), transparent 65%),
    radial-gradient(720px 460px at 12% 6%, rgba(35, 60, 140, 0.2), transparent 62%),
    radial-gradient(640px 420px at 58% 108%, rgba(38, 120, 110, 0.14), transparent 62%),
    radial-gradient(1.4px 1.4px at 12% 22%, rgba(255, 255, 255, 0.55), transparent 100%),
    radial-gradient(1.2px 1.2px at 26% 64%, rgba(255, 255, 255, 0.4), transparent 100%),
    radial-gradient(1.6px 1.6px at 38% 14%, rgba(255, 255, 255, 0.5), transparent 100%),
    radial-gradient(1px 1px at 46% 82%, rgba(255, 255, 255, 0.35), transparent 100%),
    radial-gradient(1.3px 1.3px at 58% 34%, rgba(255, 255, 255, 0.45), transparent 100%),
    radial-gradient(1.1px 1.1px at 67% 72%, rgba(255, 255, 255, 0.3), transparent 100%),
    radial-gradient(1.5px 1.5px at 74% 18%, rgba(255, 255, 255, 0.5), transparent 100%),
    radial-gradient(1px 1px at 86% 54%, rgba(255, 255, 255, 0.35), transparent 100%),
    radial-gradient(1.4px 1.4px at 92% 86%, rgba(255, 255, 255, 0.42), transparent 100%),
    linear-gradient(180deg, #070914 0%, #060812 100%);
  background-repeat: no-repeat;
}
[data-testid="pipeline-stage"] .react-flow__pane,
[data-testid="pipeline-stage"] .react-flow__renderer {
  background: transparent;
}
[data-testid="pipeline-stage"] .react-flow__controls {
  left: auto;
  right: 12px;
  bottom: 12px;
  border: 1px solid #2a3850;
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 18px 40px -18px rgba(0, 0, 0, 0.9);
}
[data-testid="pipeline-stage"] .react-flow__controls-button {
  width: 30px;
  height: 30px;
  border-bottom: 1px solid #1b2742;
  background: #0c1122;
  color: #a8b6dc;
}
[data-testid="pipeline-stage"] .react-flow__controls-button:last-child {
  border-bottom: 0;
}
[data-testid="pipeline-stage"] .react-flow__controls-button:hover {
  background: #152340;
  color: #f8fafc;
}
[data-testid="pipeline-stage"] .react-flow__controls-button svg {
  fill: currentColor;
}
[data-testid="pipeline-stage"] .react-flow__minimap {
  border: 1px solid #2a3850;
  border-radius: 12px;
  background: #0c1122;
}
[data-testid="pipeline-stage"] .react-flow__minimap-mask {
  fill: rgba(7, 9, 20, 0.66);
}
[data-testid="pipeline-stage"] .react-flow__handle {
  width: 8px;
  height: 8px;
  border: 1px solid #0c1122;
  background: #60a5fa;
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
body:has([data-testid="pipeline-stage"][data-fullscreen="true"]) .z-50 {
  z-index: 120 !important;
}
`;

interface PipelineStageProps {
  title: string;
  subtitle: string;
  versionLabel: string;
  saved: boolean;
  savedLabel: string;
  savedMessage: string;
  saveError: string | null;
  validationOk: boolean;
  validationMessage: string;
  saveLabel: string;
  savingLabel: string;
  pending: boolean;
  onSave: () => void;
  approvalsTitle: string;
  approvalsLabel: string;
  fullscreenLabel: string;
  exitFullscreenLabel: string;
  viewFreeLabel: string;
  viewGridLabel: string;
  viewMode: PipelineViewMode;
  onViewModeChange: (mode: PipelineViewMode) => void;
  paletteTitle: string;
  paletteHint: string;
  paletteGroupLabel: string;
  paletteItems: readonly PipelinePaletteItem[];
  onAdd: (type: PipelineNodeType) => void;
  addMenu: ReactNode;
  legendDirect: string;
  legendDrive: string;
  children: ReactNode;
}

export function PipelineStage({
  title,
  subtitle,
  versionLabel,
  saved,
  savedLabel,
  savedMessage,
  saveError,
  validationOk,
  validationMessage,
  saveLabel,
  savingLabel,
  pending,
  onSave,
  approvalsTitle,
  approvalsLabel,
  fullscreenLabel,
  exitFullscreenLabel,
  viewFreeLabel,
  viewGridLabel,
  viewMode,
  onViewModeChange,
  paletteTitle,
  paletteHint,
  paletteGroupLabel,
  paletteItems,
  onAdd,
  addMenu,
  legendDirect,
  legendDrive,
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
        'relative overflow-hidden text-[#f8fafc]',
        fullscreen
          ? 'fixed inset-0 z-80 h-dvh w-screen rounded-none'
          : 'h-[clamp(560px,70vh,840px)] rounded-3xl border border-[#22304d] shadow-[0_30px_80px_-44px_rgba(0,0,0,0.8)]',
      )}
    >
      <style>{PIPELINE_STAGE_CSS}</style>
      <div className="absolute inset-0">{children}</div>
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 bg-linear-to-b from-[#070914] via-[#070914]/85 to-transparent px-4 pt-3 pb-8 sm:px-5">
        <div className="pointer-events-auto">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[15px] font-semibold text-[#f8fafc]" data-testid="pipeline-title">{title}</p>
              <p className="text-[11px] leading-4 text-[#a8b6dc]">{subtitle}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/posts/review"
                data-testid="pipeline-approvals"
                className="inline-flex items-center gap-2 rounded-full border border-[#3a3a3a] bg-[#101010]/90 px-3 py-1 text-[11px] text-[#a8b6dc] transition-colors hover:border-[#fbbf24] hover:text-[#f8fafc]"
              >
                <span>{approvalsTitle}</span>
                <span className="rounded-full bg-[#fbbf24]/15 px-2 py-0.5 font-semibold text-[#fbbf24]">{approvalsLabel}</span>
              </Link>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2a3850] bg-[#0c1122]/80 px-2.5 py-1 text-[10px] text-[#a8b6dc]">
                <span aria-hidden className={cn('size-1.5 rounded-full', saved ? 'bg-[#22c55e]' : 'bg-[#fbbf24]')} />
                <span data-testid="pipeline-version">{versionLabel}</span>
                {saved ? <span data-testid="pipeline-save-status" className="text-[#6ee7aa]">· {savedLabel}</span> : null}
              </span>
              <button
                type="button"
                data-testid="pipeline-fullscreen-toggle"
                aria-pressed={fullscreen}
                aria-label={fullscreenActionLabel}
                title={fullscreenActionLabel}
                onClick={() => setFullscreen((current) => !current)}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-[#2a3850] bg-[#0c1122]/80 px-2.5 py-1 text-[10px] font-medium text-[#a8b6dc] transition-colors hover:border-[#60a5fa] hover:text-[#f8fafc]"
              >
                {fullscreen ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}
                <span className="hidden sm:inline">{fullscreenActionLabel}</span>
              </button>
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {addMenu}
              <button
                type="button"
                data-testid="pipeline-view-toggle"
                aria-pressed={viewMode === 'grid'}
                aria-label={`${viewFreeLabel} / ${viewGridLabel}`}
                title={`${viewFreeLabel} / ${viewGridLabel}`}
                onClick={() => onViewModeChange(viewMode === 'grid' ? 'free' : 'grid')}
                className="inline-flex items-center gap-0.5 rounded-full border border-[#2a3850] bg-[#0c1122]/80 p-0.5 text-[10px] font-semibold text-[#7c89ad]"
              >
                <span className={cn('rounded-full px-2 py-1', viewMode === 'free' && 'bg-[#1c2b49] text-[#f8fafc]')}>{viewFreeLabel}</span>
                <span className={cn('rounded-full px-2 py-1', viewMode === 'grid' && 'bg-[#1c2b49] text-[#f8fafc]')}>{viewGridLabel}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <p
                role="status"
                data-testid="pipeline-validation"
                className={cn('text-[11px]', validationOk ? 'text-[#6ee7aa]' : 'text-[#f87171]')}
              >
                {validationMessage}
              </p>
              {saved ? (
                <p role="status" data-testid="pipeline-saved" className="text-[11px] font-medium text-[#6ee7aa]">
                  {savedMessage}
                </p>
              ) : null}
              {saveError !== null ? (
                <p role="alert" className="text-[11px] text-[#f87171]">{saveError}</p>
              ) : null}
              <button
                type="button"
                data-testid="pipeline-save"
                disabled={!validationOk || pending}
                onClick={onSave}
                className="inline-flex min-h-8 items-center rounded-full bg-[#2563eb] px-4 text-[11px] font-semibold text-white transition-colors hover:bg-[#3b82f6] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {pending ? savingLabel : saveLabel}
              </button>
            </div>
          </div>
        </div>
      </header>
      <div className="absolute top-28 bottom-6 left-4 z-20 hidden w-48 sm:block">
        <div className="pointer-events-auto max-h-full overflow-y-auto">
          <PipelinePalette
            title={paletteTitle}
            hint={paletteHint}
            groupLabel={paletteGroupLabel}
            items={paletteItems}
            disabled={pending}
            onAdd={onAdd}
          />
        </div>
      </div>
      <div
        data-testid="pipeline-legend"
        className="pointer-events-none absolute inset-x-4 bottom-3 z-10 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-center text-[10px] text-[#7c89ad]"
      >
        <span>{legendDirect}</span>
        <span>{legendDrive}</span>
      </div>
    </div>
  );
}
