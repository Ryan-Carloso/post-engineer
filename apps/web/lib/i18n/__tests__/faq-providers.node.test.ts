import { describe, expect, it } from 'vitest';
import { PROVIDER_CONNECT_REQUIREMENT, PUBLIC_PROVIDERS } from '@/lib/contracts/providers';
import { landing as landingEn } from '../locales/en/home';
import { landing as landingPt } from '../locales/pt/home';

function faqNames(answer: string, suffix: string): string[] {
  const firstSentence = answer.split('. ')[0];
  if (!firstSentence.endsWith(suffix)) throw new Error(`FAQ answer does not end with "${suffix}": ${answer}`);
  const list = firstSentence.slice(0, -suffix.length);
  return list.split(', ').flatMap((part) => part.split(/ and | e /));
}

describe('landing FAQ — platform list matches the canonical public providers', () => {
  const expected = PUBLIC_PROVIDERS.map((provider) => PROVIDER_CONNECT_REQUIREMENT[provider].displayName);

  it('lists exactly PUBLIC_PROVIDERS in the English FAQ', () => {
    expect(faqNames(landingEn.faqPlatformsA, ' connect today')).toEqual(expected);
  });

  it('lists exactly PUBLIC_PROVIDERS in the Portuguese FAQ', () => {
    expect(faqNames(landingPt.faqPlatformsA, ' conectam hoje')).toEqual(expected);
  });
});
