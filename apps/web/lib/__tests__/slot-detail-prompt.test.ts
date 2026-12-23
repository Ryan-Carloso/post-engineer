import { describe, expect, it } from 'vitest';
import { narrowPostPrompt } from '@/lib/slot-detail';

describe('narrowPostPrompt', () => {
  it('accepts a complete prompt record with a content hash', () => {
    expect(narrowPostPrompt({ slug: 'calm', title: 'Calm', version: 2, hash: null, source: 'user' })).toEqual({
      slug: 'calm',
      title: 'Calm',
      version: 2,
      hash: null,
      source: 'user',
    });
    expect(narrowPostPrompt({ slug: 'calm', title: 'Calm', version: null, hash: 'a'.repeat(64), source: 'official' })).toEqual({
      slug: 'calm',
      title: 'Calm',
      version: null,
      hash: 'a'.repeat(64),
      source: 'official',
    });
  });

  it('rejects malformed records', () => {
    expect(narrowPostPrompt(null)).toBeNull();
    expect(narrowPostPrompt({ slug: 1, title: 'T', version: 1, hash: null, source: 'user' })).toBeNull();
    expect(narrowPostPrompt({ slug: 's', title: 'T', version: '1', hash: null, source: 'user' })).toBeNull();
    expect(narrowPostPrompt({ slug: 's', title: 'T', version: 1, hash: 2, source: 'user' })).toBeNull();
    expect(narrowPostPrompt({ slug: 's', title: 'T', version: 1, hash: null, source: 'other' })).toBeNull();
  });
});
