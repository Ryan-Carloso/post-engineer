import { HttpStatusError } from '@/lib/errors';

export async function revokeAllAccess(): Promise<void> {
  const response = await fetch('/api/account/revoke-access', { method: 'POST' });
  if (!response.ok) throw new HttpStatusError('Failed to end the access of API keys and apps', response.status);
}
