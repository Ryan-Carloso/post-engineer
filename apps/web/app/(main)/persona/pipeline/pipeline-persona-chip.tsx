'use client';

import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export interface PipelinePersonaOption {
  id: string;
  name: string;
}

interface PipelinePersonaChipProps {
  currentId: string;
  currentName: string;
  options: readonly PipelinePersonaOption[];
  label: string;
  hrefFor: (id: string) => string;
}

export function PipelinePersonaChip({ currentId, currentName, options, label, hrefFor }: PipelinePersonaChipProps) {
  if (options.length < 2) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="pipeline-persona-chip"
          aria-label={label}
          title={label}
          className="inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-full border border-[#2a3850] bg-[#0c1122]/80 px-2.5 py-1 text-[11px] font-medium text-[#dbe4f6] transition-colors hover:border-[#60a5fa] hover:text-[#f8fafc]"
        >
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-[#60a5fa]" />
          <span className="max-w-40 truncate">{currentName}</span>
          <ChevronDown className="size-3.5 shrink-0" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="border-[#2a3850] bg-[#0c1122] text-[#dbe4f6] shadow-[0_20px_50px_-20px_rgba(0,0,0,0.9)]">
        {options.map((option) => (
          <DropdownMenuItem key={option.id} asChild>
            <Link
              href={hrefFor(option.id)}
              data-testid={`pipeline-persona-option-${option.id}`}
              aria-current={option.id === currentId ? 'true' : undefined}
              className="flex items-center gap-2 text-[12px] text-[#dbe4f6]"
            >
              <span aria-hidden className={cn('size-2 shrink-0 rounded-full', option.id === currentId ? 'bg-[#60a5fa]' : 'bg-[#3a4a6b]')} />
              <span className="truncate">{option.name}</span>
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
