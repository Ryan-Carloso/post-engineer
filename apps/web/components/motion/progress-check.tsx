export type ProgressCheckState = 'pending' | 'done';

export function ProgressCheck({ state }: { state: ProgressCheckState }): React.ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-state={state}
      className="size-4 motion-progress-check"
    >
      <circle cx="12" cy="12" r="10" pathLength="100" />
      {state === 'done' ? <path d="m7.5 12.5 3 3 6-6.5" pathLength="100" /> : null}
    </svg>
  );
}
