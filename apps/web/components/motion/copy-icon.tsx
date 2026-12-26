import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';

const LAYER_CLASS = 'absolute inset-0 transition duration-200 ease-out';
const HIDDEN_CLASS = 'scale-50 opacity-0 blur-xs';

export function CopyIcon({ copied }: { copied: boolean }): React.ReactElement {
  return (
    <span aria-hidden="true" data-copied={copied} className="relative inline-block size-4 shrink-0">
      <Copy className={cn(LAYER_CLASS, 'size-4', copied && HIDDEN_CLASS)} />
      <Check className={cn(LAYER_CLASS, 'size-4', !copied && HIDDEN_CLASS)} />
    </span>
  );
}
