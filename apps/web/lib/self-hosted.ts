import 'server-only';

export function isSelfHosted(value: string | undefined = process.env.SELF_HOSTED): boolean {
  return value === 'true';
}
