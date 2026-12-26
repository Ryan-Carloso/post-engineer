'use client';

import type { ReactElement } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip';

export function Hint({ label, children }: { label: string; children: ReactElement }): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent className="z-50 motion-menu rounded-md bg-ink px-2 py-1 text-xs font-medium text-on-ink shadow-md">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
