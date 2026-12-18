import { PiDevicesFill, PiOpenAiLogo } from 'react-icons/pi';
import { SiClaudecode, SiCursor, SiMeta, SiOpencode, SiX } from 'react-icons/si';
import { cn } from '@/lib/utils';

export type AgentId = 'claude' | 'openai' | 'opencode' | 'cursor' | 'muse' | 'grok' | 'other';

const AGENTS: Record<AgentId, { Icon: () => React.JSX.Element; tile: string }> = {
  claude: {
    Icon: () => <SiClaudecode className="size-[62%]" />,
    tile: 'border-line bg-[#f7f5f2] text-[#D97757]',
  },
  openai: {
    Icon: () => <PiOpenAiLogo className="size-[62%]" />,
    tile: 'border-line bg-[#f7f5f2] text-[#10a37f]',
  },
  opencode: {
    Icon: () => <SiOpencode className="size-[62%]" />,
    tile: 'border-line bg-card text-ink',
  },
  cursor: {
    Icon: () => <SiCursor className="size-[62%]" />,
    tile: 'border-line bg-card text-ink',
  },
  muse: {
    Icon: () => <SiMeta className="size-[62%]" />,
    tile: 'border-line bg-[#f7f5f2] text-[#0082fb]',
  },
  grok: {
    Icon: () => <SiX className="size-[62%]" />,
    tile: 'border-line bg-card text-ink',
  },
  other: {
    Icon: () => <PiDevicesFill className="size-[62%]" />,
    tile: 'border-line bg-card text-ink-soft',
  },
};

export function AgentIcon({ id, className }: { id: AgentId; className?: string }): React.JSX.Element {
  const { Icon, tile } = AGENTS[id];
  return (
    <span data-agent-icon={id} className={cn('flex items-center justify-center', tile, className)}>
      <Icon />
    </span>
  );
}

export default function AgentLogos({
  agents,
  size = 'lg',
  className,
}: {
  agents: AgentId[];
  size?: 'sm' | 'lg';
  className?: string;
}) {
  return (
    <div className={cn('flex shrink-0 items-center gap-2.5', className)} aria-hidden="true">
      {agents.map((id) => {
        const { Icon, tile } = AGENTS[id];
        return (
          <span
            key={id}
            data-agent={id}
            className={cn(
              'flex items-center justify-center rounded-xl border shadow-[0_4px_12px_rgba(16,23,40,0.08)]',
              size === 'lg' ? 'size-16' : 'size-10',
              tile,
            )}
          >
            <Icon />
          </span>
        );
      })}
    </div>
  );
}
