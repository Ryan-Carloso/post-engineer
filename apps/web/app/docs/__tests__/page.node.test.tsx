import { readFile } from 'node:fs/promises';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SITE_URL } from '@/lib/seo';
import DocsPage from '../page';
import DocSlugPage, { generateMetadata, generateStaticParams } from '../[slug]/page';

describe('app/docs — server-rendered docs pages', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', () => {
      throw new Error('fetch must not run during docs render');
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the docs index with its title and a link to /docs/mcp', () => {
    const markup = renderToStaticMarkup(<DocsPage />);
    expect(markup).toContain('Documentation');
    expect(markup).toContain('href="/docs/mcp"');
  });

  it('renders the mcp guide with its title and its tool list', async () => {
    const element = await DocSlugPage({ params: Promise.resolve({ slug: 'mcp' }) });
    const markup = renderToStaticMarkup(element);
    expect(markup).toContain('MCP server');
    expect(markup).toContain('publish_video');
  });

  it('renders mcp code blocks with horizontal scrolling as a fallback', async () => {
    const element = await DocSlugPage({ params: Promise.resolve({ slug: 'mcp' }) });
    const markup = renderToStaticMarkup(element);
    const pre = markup.match(/<pre[^>]*>/)?.[0] ?? '';
    expect(pre).toContain('overflow-x-auto');
  });

  it('wraps long code lines inside the block via the global pre rule', async () => {
    const css = await readFile(new URL('../../globals.css', import.meta.url), 'utf8');
    const preRule = css.match(/(?:^|\n)pre \{([^}]*)\}/)?.[1] ?? '';
    expect(preRule).toContain('white-space: pre-wrap');
    expect(preRule).toContain('overflow-wrap: break-word');
    expect(preRule).toContain('max-width: 100%');
  });

  it('statically generates every docs slug', () => {
    expect(generateStaticParams()).toEqual([
      { slug: 'mcp' },
      { slug: 'api' },
      { slug: 'use-cases' },
      { slug: 'integrations' },
    ]);
  });

  it('returns the mcp canonical from generateMetadata', async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ slug: 'mcp' }) });
    const alternates = metadata.alternates as { canonical?: string };
    expect(alternates.canonical).toBe(`${SITE_URL}/docs/mcp`);
  });

  it('calls notFound for an unknown slug', async () => {
    await expect(DocSlugPage({ params: Promise.resolve({ slug: 'no-such-guide' }) })).rejects.toThrow(
      'NEXT_HTTP_ERROR_FALLBACK;404',
    );
  });
});
