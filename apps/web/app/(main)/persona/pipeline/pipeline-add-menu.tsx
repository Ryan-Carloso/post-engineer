'use client';

import type { ReactElement } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PIPELINE_NODE_TYPES, type PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import { useI18n } from '@/lib/i18n/provider';
import { PIPELINE_NODE_LABEL, PIPELINE_NODE_STRIPE } from './pipeline-node-meta';

export function PipelineAddMenu({ children, onPick }: { children: ReactElement; onPick: (type: PipelineNodeType) => void }) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onClick={(event) => event.stopPropagation()}
        className="border-[#2a3850] bg-[#0c1122] text-[#dbe4f6] shadow-[0_20px_50px_-20px_rgba(0,0,0,0.9)]"
      >
        {PIPELINE_NODE_TYPES.map((type) => (
          <DropdownMenuItem
            key={type}
            data-testid={`pipeline-add-${type}`}
            className="min-h-11 gap-2 px-3 text-[#dbe4f6] focus:bg-[#152340] focus:text-[#f8fafc]"
            onSelect={() => onPick(type)}
          >
            <span className={`size-2.5 rounded-full ${PIPELINE_NODE_STRIPE[type]}`} />
            {t(PIPELINE_NODE_LABEL[type])}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
