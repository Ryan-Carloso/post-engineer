import { redactCredentialFragments } from '@/lib/scrub';

const SECRET_VALUE_PATTERN =
  /(password|passwd|secret|token|api[-_]?key|credential|private[-_]?key|session)["']?\s*[:=]\s*["']?([^\s,;"']+)|(bearer)\s+([^\s,;"']+)|\b(sk-(?:or-v1-)?[A-Za-z0-9_-]{20,})/gi;

const ABSOLUTE_PATH_PATTERN = /(?<![\w:/<>])(?:\/[\w.\-~]+)+/g;
const REDACTED = '[redacted]';
const TRUNCATION_MARKER = '\n…\n';

type ScrubRoot = [string, string];

export function scrubSecretValues(text: string): string {
  return redactCredentialFragments(
    text.replace(
      SECRET_VALUE_PATTERN,
      (
        _match: string,
        key: string | undefined,
        _value: string | undefined,
        bearer: string | undefined,
      ): string => {
        const name = key ?? bearer;
        if (name === undefined) return REDACTED;
        return `${name}${key !== undefined ? '=' : ' '}${REDACTED}`;
      },
    ),
  );
}

function replacePaths(text: string, roots: Array<ScrubRoot>): string {
  let result = text;
  for (const [root, placeholder] of [...roots].sort((a, b) => b[0].length - a[0].length)) {
    result = result.split(root).join(placeholder);
  }
  result = result.replace(/(<home>|<storage>)(?:\/[^\s"'/<>]+)+\/([^\s"'/<>]+)/g, '$1/$2');
  return result.replace(ABSOLUTE_PATH_PATTERN, (match: string) => {
    const name = match.slice(match.lastIndexOf('/') + 1);
    return `<path>/${name}`;
  });
}

export function scrubErrorText(text: string, maxChars = 500, roots: Array<ScrubRoot> = []): string {
  if (text === '') return '';
  const cleaned = replacePaths(scrubSecretValues(text), roots);
  if (cleaned.length <= maxChars) return cleaned;
  const firstLine = cleaned.split('\n', 1)[0] ?? '';
  const tailBudget = maxChars - firstLine.length - TRUNCATION_MARKER.length;
  if (firstLine.length < cleaned.length && tailBudget > 0) {
    return firstLine + TRUNCATION_MARKER + cleaned.slice(cleaned.length - tailBudget);
  }
  if (maxChars <= TRUNCATION_MARKER.length) return cleaned.slice(0, maxChars);
  const headBudget = Math.floor((maxChars - TRUNCATION_MARKER.length) / 2);
  const tailChars = maxChars - TRUNCATION_MARKER.length - headBudget;
  return cleaned.slice(0, headBudget) + TRUNCATION_MARKER + cleaned.slice(cleaned.length - tailChars);
}

const MAX_STACK_CHARS = 4000;
const MAX_CAUSE_DEPTH = 3;

export function scrubError(error: Error, depth = 0): Error {
  const scrubbed = new Error(scrubErrorText(error.message));
  scrubbed.name = error.name;
  scrubbed.stack = error.stack === undefined ? undefined : scrubErrorText(error.stack, MAX_STACK_CHARS);
  if (error.cause instanceof Error && depth < MAX_CAUSE_DEPTH) {
    scrubbed.cause = scrubError(error.cause, depth + 1);
  }
  return scrubbed;
}

export function scrubTextLeaves(value: unknown, maxChars = 500, depth = 0): unknown {
  if (typeof value === 'string') return scrubErrorText(value, maxChars);
  if (depth >= 5) return value;
  if (Array.isArray(value)) return value.map((item) => scrubTextLeaves(item, maxChars, depth + 1));
  if (value !== null && typeof value === 'object') {
    const scrubbed: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) scrubbed[key] = scrubTextLeaves(item, maxChars, depth + 1);
    return scrubbed;
  }
  return value;
}

export function errorMessageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : '';
}
