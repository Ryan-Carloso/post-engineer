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
        className="border-border bg-popover text-code-foreground shadow-lg"
      >
        {PIPELINE_NODE_TYPES.map((type) => (
          <DropdownMenuItem
            key={type}
            data-testid={`pipeline-add-${type}`}
            className="min-h-11 gap-2 px-3 text-code-foreground focus:bg-secondary focus:text-foreground"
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
