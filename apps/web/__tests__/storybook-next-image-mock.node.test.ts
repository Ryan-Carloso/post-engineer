import { describe, expect, it } from 'vitest';

import { resolveAssetSrc } from '../.storybook/mocks/next-image';

describe('storybook next/image mock', () => {
  it('keeps root-absolute assets inside the Storybook base path', () => {
    expect(resolveAssetSrc('/logo.png', 'https://ryan-carloso.github.io/post-engineer/pr-1108/iframe.html?id=x')).toBe(
      'https://ryan-carloso.github.io/post-engineer/pr-1108/logo.png',
    );
  });

  it('keeps the origin root when Storybook is served from the root', () => {
    expect(resolveAssetSrc('/logo.png', 'http://localhost:6006/iframe.html')).toBe('http://localhost:6006/logo.png');
  });

  it('leaves relative, protocol-relative and data sources untouched', () => {
    expect(resolveAssetSrc('logo.png', 'http://localhost:6006/iframe.html')).toBe('logo.png');
    expect(resolveAssetSrc('//cdn.example.com/logo.png', 'http://localhost:6006/iframe.html')).toBe(
      '//cdn.example.com/logo.png',
    );
    expect(resolveAssetSrc('data:image/png;base64,abc', 'http://localhost:6006/iframe.html')).toBe(
      'data:image/png;base64,abc',
    );
  });
});
