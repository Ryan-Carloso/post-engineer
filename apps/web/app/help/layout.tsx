import DocsFrame from '@/components/docs-frame';

export default function HelpLayout({ children }: { children: React.ReactNode }) {
  return <DocsFrame>{children}</DocsFrame>;
}
