import * as React from 'react';
import { cn } from '@/lib/utils';

const PanelHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col space-y-1.5 text-center sm:text-left', className)} {...props} />
);
PanelHeader.displayName = 'PanelHeader';

const PanelFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2', className)} {...props} />
);
PanelFooter.displayName = 'PanelFooter';

export { PanelHeader, PanelFooter };
