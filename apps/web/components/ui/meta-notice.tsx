import { Note } from '@/components/ui/note';

export function MetaNotice({
  title,
  hint,
  linkLabel,
  href,
  testId,
}: {
  title?: string;
  hint: string;
  linkLabel: string;
  href: string;
  testId?: string;
}) {
  return (
    <Note
      testId={testId}
      title={title}
      message={
        <>
          {hint}{' '}
          <a href={href} target="_blank" rel="noreferrer" className="font-semibold underline">
            {linkLabel}
          </a>
        </>
      }
    />
  );
}
