export function isPasswordLoginEnabled(
  value: string | undefined = process.env.NEXT_PUBLIC_PASSWORD_LOGIN,
): boolean {
  return value === 'true';
}
