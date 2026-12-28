import Link from 'next/link';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { localize, type DocBlock, type DocLocale, type DocPage, type LocalizedText } from '@/lib/docs/types';
import { TOOL_DESCRIPTIONS } from '@/scripts/llms-full-content.mjs';

function DocLink({ href, text, locale }: { href: LocalizedText; text: string; locale: DocLocale }) {
  const url = localize(href, locale);
  if (url.startsWith('/')) {
    return (
      <Link href={url} className="font-medium text-brand hover:underline">
        {text}
      </Link>
    );
  }
  return (
    <a href={url} target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">
      {text}
    </a>
  );
}

function renderBlock(block: DocBlock, locale: DocLocale, key: string) {
  if (block.kind === 'heading') {
    if (block.level === 2) {
      return (
        <h2 key={key} className="mt-8 text-xl font-bold tracking-tight text-ink">
          {localize(block.text, locale)}
        </h2>
      );
    }
    return (
      <h3 key={key} className="mt-6 text-lg font-bold tracking-tight text-ink">
        {localize(block.text, locale)}
      </h3>
    );
  }
  if (block.kind === 'paragraph') {
    return (
      <p key={key} className="mt-4 leading-relaxed text-ink-soft">
        {localize(block.text, locale)}
      </p>
    );
  }
  if (block.kind === 'list') {
    return (
      <ul key={key} className="mt-4 list-disc space-y-2 pl-6 leading-relaxed text-ink-soft">
        {block.items.map((item, index) => (
          <li key={`${localize(item, locale).slice(0, 24)}-${index}`}>{localize(item, locale)}</li>
        ))}
      </ul>
    );
  }
  if (block.kind === 'code') {
    return (
      <pre
        key={key}
        className="mt-4 overflow-x-auto rounded-xl bg-surface p-4 text-sm leading-relaxed text-ink"
      >
        <code>{block.code}</code>
      </pre>
    );
  }
  if (block.kind === 'link') {
    return (
      <p key={key} className="mt-4 leading-relaxed">
        <DocLink href={block.href} text={localize(block.text, locale)} locale={locale} />
      </p>
    );
  }
  if (block.kind === 'toolList') {
    return (
      <dl key={key} className="mt-4 space-y-3">
        {TOOL_DESCRIPTIONS.map(([name, description]) => (
          <div key={name}>
            <dt>
              <code className="rounded bg-surface px-1.5 py-0.5 text-sm font-semibold text-ink">{name}</code>
            </dt>
            <dd className="mt-1 leading-relaxed text-ink-soft">{description}</dd>
          </div>
        ))}
      </dl>
    );
  }
  if (block.kind === 'providerList') {
    return (
      <ul key={key} className="mt-4 list-disc space-y-2 pl-6 leading-relaxed text-ink-soft">
        {block.providers.map((provider) => (
          <li key={provider}>{PROVIDER_LABELS[provider]}</li>
        ))}
      </ul>
    );
  }
  return null;
}

function docIndexLink(page: DocPage, locale: DocLocale): { href: string; label: string } {
  if (page.section === 'docs') return { href: '/docs', label: 'Documentation' };
  if (locale === 'en') return { href: '/en/help', label: 'Help' };
  return { href: '/help', label: 'Ajuda' };
}

function helpAlternateLink(page: DocPage, locale: DocLocale): { href: string; label: string } | null {
  if (page.section !== 'help') return null;
  const suffix = page.slug === null ? '' : `/${page.slug}`;
  if (locale === 'en') return { href: `/help${suffix}`, label: 'Versão em português' };
  return { href: `/en/help${suffix}`, label: 'English version' };
}

export default function DocArticle({ page, locale }: { page: DocPage; locale: DocLocale }) {
  const { href: indexPath, label: indexLabel } = docIndexLink(page, locale);
  const alternate = helpAlternateLink(page, locale);
  return (
    <div>
      {alternate !== null && (
        <p className="mb-4 text-sm">
          <Link href={alternate.href} className="font-medium text-brand hover:underline">
            {alternate.label}
          </Link>
        </p>
      )}
      {page.slug !== null && (
        <Link href={indexPath} className="text-sm text-muted-text hover:text-ink">
          ← {indexLabel}
        </Link>
      )}
      <h1 className="mt-6 text-3xl font-bold tracking-tight text-ink sm:text-4xl">
        {localize(page.title, locale)}
      </h1>
      <p className="mt-2 text-sm text-faint">Updated {page.updatedAt}</p>
      <p className="mt-4 leading-relaxed text-ink-soft">{localize(page.description, locale)}</p>
      <div className="mt-8 rounded-3xl border border-hairline bg-card p-6 shadow-sm sm:p-8">
        {page.blocks.map((block, index) => renderBlock(block, locale, `${block.kind}-${index}`))}
      </div>
    </div>
  );
}
