import { describe, expect, it } from 'vitest';
import { normalizedWords, scriptMatch, SCRIPT_MISMATCH_THRESHOLD, srtToText } from '../caption-words';

const SRT = [
  '1',
  '00:00:00,000 --> 00:00:02,500',
  'Olá, <font color="#fff">pessoal</font>!',
  '',
  '2',
  '00:00:02,500 --> 00:00:05,000',
  '{\\an8}Em 2024 eu aprendi',
  '42',
  '',
].join('\r\n');

describe('srtToText', () => {
  it('drops cue numbers, timings and markup but keeps spoken numbers', () => {
    expect(srtToText(SRT)).toBe('Olá, pessoal ! Em 2024 eu aprendi 42');
  });

  it('returns an empty string for a file with no speech', () => {
    expect(srtToText('1\n00:00:00,000 --> 00:00:01,000\n\n')).toBe('');
  });
});

describe('normalizedWords', () => {
  it('lowercases and strips accents and punctuation', () => {
    expect(normalizedWords('Olá, Ação! Não-é "isso"?')).toEqual(['ola', 'acao', 'nao', 'e', 'isso']);
  });
});

describe('scriptMatch', () => {
  it('is the share of distinct script words found in the speech', () => {
    expect(scriptMatch('Olá pessoal, olá mundo', 'ola PESSOAL tudo bem')).toEqual({ similarity: 0.667, mismatch: false });
  });

  it('flags a mismatch below the threshold', () => {
    expect(SCRIPT_MISMATCH_THRESHOLD).toBe(0.5);
    expect(scriptMatch('um dois tres quatro', 'um cinco seis')).toEqual({ similarity: 0.25, mismatch: true });
    expect(scriptMatch('um dois', 'um tres')).toEqual({ similarity: 0.5, mismatch: false });
  });

  it('has nothing to compare when the script has no words', () => {
    expect(scriptMatch(' — ', 'qualquer coisa')).toBeNull();
  });
});
