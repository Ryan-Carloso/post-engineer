import { describe, expect, it } from 'vitest';
import { dropHtmlBlocks, replaceHtmlTags } from '@/lib/html-blocks';

function textOf(html: string): string {
  return replaceHtmlTags(dropHtmlBlocks(html, ['script', 'style', 'noscript', 'template']))
    .replace(/\s+/g, ' ')
    .trim();
}

describe('dropHtmlBlocks and replaceHtmlTags', () => {
  it.each([
    ['comments', 'a<!-- hidden -->b', 'a b'],
    ['a comment that holds a tag', 'a<!-- <script> -->b<b>c</b>', 'a b c'],
    ['blocks in any letter case', 'a<SCRIPT type="x">hidden()</Script >b', 'a b'],
    ['a comment opener inside a script', 'a<script>"<!--"</script>b<!-- x -->c', 'a b c'],
    ['every kind of block', 'a<style>x</style>b<noscript>x</noscript>c<template>x</template>d', 'a b c d'],
    ['a tag whose name only starts like a block', '<scripted>kept</scripted>', 'kept'],
    ['a comment and a block without an end', 'a<!-- open <script>kept', 'a kept'],
    ['a less-than sign without a tag after it', '<p>1 < 2', '1 < 2'],
  ])('handles %s', (_label, html, expected) => {
    expect(textOf(html)).toBe(expected);
  });

  it.each(['<!--', '<script ', '<style>', '<', '</script', '<script></style'])(
    'reads a long run of %s in time that follows its length',
    (piece) => {
      const html = piece.repeat(Math.ceil(2_000_000 / piece.length));
      const started = performance.now();
      textOf(html);
      expect(performance.now() - started).toBeLessThan(2_000);
    },
  );
});
