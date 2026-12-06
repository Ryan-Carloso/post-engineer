import os from 'node:os';
import { errorMessageOf, scrubErrorText as scrubErrorTextBase, scrubSecretValues } from '@/lib/scrub-error-text';

export { errorMessageOf, scrubSecretValues };

function serverRoots(): Array<[string, string]> {
  const roots: Array<[string, string]> = [];
  const home = os.homedir();
  if (home !== '' && home !== '/') roots.push([home, '<home>']);
  const storage = os.tmpdir();
  if (storage !== '' && storage !== '/' && storage !== home) roots.push([storage, '<storage>']);
  return roots;
}

export function scrubErrorText(text: string, maxChars = 500): string {
  return scrubErrorTextBase(text, maxChars, serverRoots());
}

export function nonEmptyErrorReason(text: string, fallback: string, maxChars = 200): string {
  const cleaned = scrubErrorText(text, maxChars).trim();
  if (cleaned !== '') return cleaned;
  const fallbackClean = scrubErrorText(fallback, maxChars).trim();
  return fallbackClean === '' ? 'Error' : fallbackClean;
}

export function diagnosticOf(error: unknown): string {
  const name = error instanceof Error && error.name !== '' ? error.name : 'Error';
  const message = scrubErrorText(errorMessageOf(error), 400);
  return message === '' ? name : `${name}: ${message}`;
}
