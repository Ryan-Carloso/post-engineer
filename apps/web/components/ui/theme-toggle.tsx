import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/motion/hint';
import { SlidingHighlight } from '@/components/motion/sliding-highlight';

export type ThemeChoice = 'light' | 'dark' | 'system';

interface ThemeToggleLabels {
  group: string;
  light: string;
  dark: string;
  system: string;
}

interface ThemeToggleProps {
  value: ThemeChoice;
  onChange: (value: ThemeChoice, origin: HTMLElement) => void;
  labels: ThemeToggleLabels;
  disabled?: boolean;
  className?: string;
}

const ICON_PROPS = {
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

const SunIcon = () => (
  <svg {...ICON_PROPS}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);

const MoonIcon = () => (
  <svg {...ICON_PROPS}>
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </svg>
);

const MonitorIcon = () => (
  <svg {...ICON_PROPS}>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </svg>
);

const OPTIONS: ReadonlyArray<{ value: ThemeChoice; icon: () => React.JSX.Element }> = [
  { value: 'light', icon: SunIcon },
  { value: 'dark', icon: MoonIcon },
  { value: 'system', icon: MonitorIcon },
];

export function ThemeToggle({ value, onChange, labels, disabled = false, className }: ThemeToggleProps) {
  return (
    <div
      role="group"
      aria-label={labels.group}
      className={cn('relative flex h-11 items-center justify-center gap-1 rounded-xl border border-hairline bg-surface p-0.5', className)}
    >
      <SlidingHighlight activeSelector="[aria-pressed='true']" className="rounded-lg bg-card shadow-sm" />
      {OPTIONS.map(({ value: option, icon: Icon }) => {
        const isActive = option === value;
        return (
          <Hint key={option} label={labels[option]}>
            <Button variant="ghost"
              type="button"
              disabled={disabled}
              aria-pressed={isActive}
              aria-label={labels[option]}
              onClick={(event) => onChange(option, event.currentTarget)}
              className={cn(
                'relative flex h-full min-h-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold transition-colors disabled:opacity-60 md:flex-none md:px-3',
                isActive ? 'text-ink hover:bg-transparent' : 'text-muted-text hover:bg-card hover:text-ink',
              )}
            >
              <Icon />
            </Button>
          </Hint>
        );
      })}
    </div>
  );
}
