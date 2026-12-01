import { describe, expect, it } from 'vitest';

import { NEAR_DUPLICATE_COPY_MIN_SIMILARITY } from '@/lib/contracts/schedule-warnings';
import { copySimilarity, copyText, findNearDuplicate } from '../copy-similarity';

const BASE = 'Day 5 of eating only bread: my doctor called me twice and the result surprised everyone #shorts #food';

describe('copySimilarity', () => {
  it('scores identical copy 1 and unrelated copy 0', () => {
    expect(copySimilarity(BASE, BASE)).toBe(1);
    expect(copySimilarity(BASE, 'A tour of the oldest lighthouse in Portugal at sunrise')).toBe(0);
  });

  it('ignores case, punctuation and accents', () => {
    expect(copySimilarity('Ação rápida, sem café!', 'acao RAPIDA sem cafe')).toBe(1);
  });

  it('compares word trigrams with Jaccard', () => {
    expect(copySimilarity('a b c d', 'a b c e')).toBeCloseTo(1 / 3);
  });

  it('compares short copy under three words as one shingle', () => {
    expect(copySimilarity('Hello world', 'hello, world')).toBe(1);
    expect(copySimilarity('Hello world', 'hello there')).toBe(0);
  });

  it('scores empty copy 0', () => {
    expect(copySimilarity('', BASE)).toBe(0);
    expect(copySimilarity('!!!', '???')).toBe(0);
  });
});

describe('copyText', () => {
  it('joins the present fields', () => {
    expect(copyText('Title', 'Body')).toBe('Title\nBody');
    expect(copyText(null, 'Body')).toBe('Body');
    expect(copyText('Title', null)).toBe('Title');
  });
});

describe('findNearDuplicate', () => {
  const nearCopy = BASE.replace('Day 5', 'Day 6');

  it('names the most similar candidate at or above the threshold', () => {
    const match = findNearDuplicate(
      BASE,
      [
        { id: 'unrelated', title: 'Lighthouse tour', description: 'Sunrise at the oldest lighthouse in Portugal' },
        { id: 'near', title: null, description: nearCopy },
        { id: 'same', title: null, description: BASE },
      ],
      NEAR_DUPLICATE_COPY_MIN_SIMILARITY,
    );
    expect(match).toEqual({ id: 'same', title: null, similarity: 1 });
  });

  it('keeps the first candidate on a tie so the newest post wins', () => {
    const match = findNearDuplicate(
      BASE,
      [
        { id: 'newer', title: null, description: BASE },
        { id: 'older', title: null, description: BASE },
      ],
      NEAR_DUPLICATE_COPY_MIN_SIMILARITY,
    );
    expect(match?.id).toBe('newer');
  });

  it('rounds the reported similarity to two decimals', () => {
    const match = findNearDuplicate(BASE, [{ id: 'near', title: null, description: nearCopy }], 0);
    expect(match?.similarity).toBe(Math.round(copySimilarity(BASE, nearCopy) * 100) / 100);
    expect(match?.similarity).toBeGreaterThanOrEqual(NEAR_DUPLICATE_COPY_MIN_SIMILARITY);
  });

  it('returns null when nothing reaches the threshold', () => {
    expect(
      findNearDuplicate(BASE, [{ id: 'other', title: 'Lighthouse', description: 'Sunrise in Portugal' }], NEAR_DUPLICATE_COPY_MIN_SIMILARITY),
    ).toBeNull();
    expect(findNearDuplicate(BASE, [], NEAR_DUPLICATE_COPY_MIN_SIMILARITY)).toBeNull();
  });

  it('accepts a candidate exactly at the threshold', () => {
    expect(findNearDuplicate('a b c d', [{ id: 'x', title: null, description: 'a b c e' }], 1 / 3)?.id).toBe('x');
  });
});
