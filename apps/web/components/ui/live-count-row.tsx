export function LiveCountRow({
  label,
  subLabel,
  viewsText,
  perDayText,
}: {
  label: string;
  subLabel: string;
  viewsText: string;
  perDayText: string | null;
}): React.JSX.Element {
  return (
    <li className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <span className="min-w-0">
        <span className="block font-semibold wrap-break-word text-ink">{label}</span>
        <span className="block text-xs text-muted-text">{subLabel}</span>
      </span>
      <span className="shrink-0 text-right tabular-nums text-ink">
        <span className="block">{viewsText}</span>
        {perDayText !== null && (
          <span className="block text-xs text-muted-text">{perDayText}</span>
        )}
      </span>
    </li>
  );
}
