import { errorStrings as errorStringsEn } from './locales/en/error';
import { errorStrings as errorStringsPt } from './locales/pt/error';
import type { Locale } from './types';

const errorStrings = { en: errorStringsEn, pt: errorStringsPt } as const;

export type ErrorStrings = (typeof errorStrings)[Locale];

export function stringsForLocale(locale: Locale): ErrorStrings {
  return errorStrings[locale];
}
