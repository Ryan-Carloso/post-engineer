import type { Locale } from './types';

const errorStrings = {
  en: {
    title: 'Something went wrong',
    body: 'This page hit an error. Your saved work is safe — try again, or head back home.',
    retry: 'Try again',
    home: 'Back to home',
    digestLabel: 'Error code for support',
  },
  pt: {
    title: 'Algo deu errado',
    body: 'Esta página encontrou um erro. Seu trabalho salvo está seguro — tente de novo ou volte para o início.',
    retry: 'Tentar novamente',
    home: 'Voltar para o início',
    digestLabel: 'Código do erro para suporte',
  },
} as const;

export type ErrorStrings = (typeof errorStrings)[Locale];

export function stringsForLocale(locale: Locale): ErrorStrings {
  return errorStrings[locale];
}
