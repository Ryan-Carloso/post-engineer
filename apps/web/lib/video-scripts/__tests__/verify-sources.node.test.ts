import { describe, expect, it, vi } from 'vitest';

import type { VideoScriptSource } from '@/lib/contracts/video-scripts';
import { PinnedResponseTooLargeError } from '@/lib/ssrf/pinned-request';
import {
  SOURCE_FETCH_TIMEOUT_MS,
  SOURCE_MAX_BYTES,
  normalizeSourceText,
  pageText,
  verifySources,
  type SourceVerifierDeps,
} from '../verify-sources';

const PAGE = `<!doctype html><html><head><title>Sleep</title><style>.x{}</style>
<script>var claim = "adults who slept seven hours reported fewer headaches";</script></head>
<body><article><p>In the trial, adults who <em>slept</em> seven&nbsp;hours reported &ldquo;fewer headaches&rdquo; than the rest.</p>
<!-- adults who slept nine hours --></article></body></html>`;

const SOURCE: VideoScriptSource = {
  url: 'https://news.example.com/sleep',
  title: 'Sleep trial',
  excerpt: 'adults who slept seven hours reported "fewer headaches"',
};

function html(body: string, status = 200, contentType = 'text/html; charset=utf-8'): Response {
  return new Response(body, { status, headers: { 'content-type': contentType } });
}

function deps(overrides: Partial<SourceVerifierDeps> = {}): SourceVerifierDeps {
  return {
    lookup: vi.fn().mockResolvedValue([{ address: '93.184.216.34' }]),
    request: vi.fn().mockResolvedValue(html(PAGE)),
    ...overrides,
  };
}

describe('pageText and normalizeSourceText', () => {
  it('keeps visible text, drops scripts, styles and comments, and decodes entities', () => {
    const text = normalizeSourceText(pageText(PAGE));
    expect(text).toContain('adults who slept seven hours reported "fewer headaches" than the rest.');
    expect(text).not.toContain('var claim');
    expect(text).not.toContain('nine hours');
  });

  it('folds curly quotes, dashes, case and whitespace', () => {
    expect(normalizeSourceText('  It’s  “A” —\n B ')).toBe('it\'s "a" - b');
  });
});

describe('verifySources', () => {
  it('passes when every excerpt is on its page and fetches through the pinned address', async () => {
    const injected = deps();
    expect(await verifySources([SOURCE], injected)).toEqual({ ok: true });
    expect(injected.lookup).toHaveBeenCalledWith('news.example.com', { all: true });
    expect(injected.request).toHaveBeenCalledWith(SOURCE.url, ['93.184.216.34'], {
      headers: { Accept: 'text/html, text/plain;q=0.9', 'Accept-Encoding': 'identity' },
      timeoutMs: SOURCE_FETCH_TIMEOUT_MS,
      maxBytes: SOURCE_MAX_BYTES,
    });
  });

  it('fails an empty source list instead of treating it as verified', async () => {
    const injected = deps();
    expect(await verifySources([], injected)).toEqual({ ok: false, index: 0, reason: 'excerpt_not_found' });
    expect(injected.lookup).not.toHaveBeenCalled();
    expect(injected.request).not.toHaveBeenCalled();
  });

  it('fails an excerpt that only appears inside a script tag', async () => {
    const result = await verifySources([{ ...SOURCE, excerpt: 'var claim = "adults who slept' }], deps());
    expect(result).toEqual({ ok: false, index: 0, reason: 'excerpt_not_found' });
  });

  it('reports the index of the first failing source', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(html(PAGE))
      .mockResolvedValueOnce(html('<p>nothing here about sleep at all</p>'));
    const result = await verifySources([SOURCE, { ...SOURCE, url: 'https://other.example.com/a' }], deps({ request }));
    expect(result).toEqual({ ok: false, index: 1, reason: 'excerpt_not_found' });
  });

  it('never fetches a host that resolves to a private address', async () => {
    const injected = deps({ lookup: vi.fn().mockResolvedValue([{ address: '10.0.0.5' }]) });
    expect(await verifySources([SOURCE], injected)).toEqual({ ok: false, index: 0, reason: 'not_public' });
    expect(injected.request).not.toHaveBeenCalled();
  });

  it('never fetches a non-default port', async () => {
    const injected = deps();
    const result = await verifySources([{ ...SOURCE, url: 'https://news.example.com:8443/sleep' }], injected);
    expect(result).toEqual({ ok: false, index: 0, reason: 'not_public' });
    expect(injected.lookup).not.toHaveBeenCalled();
  });

  it('reports a host that does not resolve as unreachable', async () => {
    const injected = deps({ lookup: vi.fn().mockRejectedValue(new Error('ENOTFOUND')) });
    expect(await verifySources([SOURCE], injected)).toEqual({ ok: false, index: 0, reason: 'unreachable' });
  });

  it('reports a request error as unreachable', async () => {
    const injected = deps({ request: vi.fn().mockRejectedValue(new Error('timeout')) });
    expect(await verifySources([SOURCE], injected)).toEqual({ ok: false, index: 0, reason: 'unreachable' });
  });

  it.each([
    [301, 'redirected'],
    [404, 'http_status'],
    [503, 'http_status'],
    [413, 'too_large'],
  ] as const)('maps HTTP %i to %s', async (status, reason) => {
    const injected = deps({ request: vi.fn().mockResolvedValue(html('', status)) });
    expect(await verifySources([SOURCE], injected)).toEqual({ ok: false, index: 0, reason });
  });

  it('maps a pinned request over the byte limit to too_large', async () => {
    const injected = deps({
      request: vi.fn().mockRejectedValue(new PinnedResponseTooLargeError(SOURCE_MAX_BYTES)),
    });
    expect(await verifySources([SOURCE], injected)).toEqual({ ok: false, index: 0, reason: 'too_large' });
  });

  it('refuses a page that is not HTML or plain text', async () => {
    const injected = deps({ request: vi.fn().mockResolvedValue(html(PAGE, 200, 'application/pdf')) });
    expect(await verifySources([SOURCE], injected)).toEqual({ ok: false, index: 0, reason: 'not_text' });
  });

  it('accepts a plain text page', async () => {
    const injected = deps({
      request: vi.fn().mockResolvedValue(html('Adults who slept seven hours reported "fewer headaches".', 200, 'text/plain')),
    });
    expect(await verifySources([SOURCE], injected)).toEqual({ ok: true });
  });
});
