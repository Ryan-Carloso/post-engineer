import { dispatchEnvProblems } from '@/lib/dispatch/config';
import { trustedProxyHopsProblem } from '@/lib/rate-limit';

export const REQUIRED_SERVER_ENV = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'TOKEN_ENCRYPTION_KEY',
  'NEXT_PUBLIC_APP_URL',
] as const;

export function missingServerEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return REQUIRED_SERVER_ENV.filter((name) => !env[name]?.trim());
}

export function tokenEncryptionKeyProblem(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const raw = env.TOKEN_ENCRYPTION_KEY;
  if (raw === undefined || raw.trim().length === 0) return null;
  const decoded = Buffer.from(raw.trim(), 'base64');
  if (decoded.length !== 32) {
    return 'TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (base64, AES-256)';
  }
  return null;
}

export function assertServerEnv(env: NodeJS.ProcessEnv = process.env): void {
  const missing = missingServerEnv(env);
  if (missing.length > 0) {
    throw new Error(
      `Missing required server environment variables: ${missing.join(', ')}. ` +
        'Set them in the environment (see apps/web/.env.example) and redeploy; the server refuses to start misconfigured.',
    );
  }
  const keyProblem = tokenEncryptionKeyProblem(env);
  if (keyProblem !== null) {
    throw new Error(`Invalid server environment variable: ${keyProblem}. The server refuses to start misconfigured.`);
  }
  const dispatch = dispatchEnvProblems(env);
  if (dispatch.length > 0) {
    throw new Error(`Invalid publish dispatch configuration: ${dispatch.join('; ')}. The server refuses to start misconfigured.`);
  }
  const hopsProblem = trustedProxyHopsProblem(env);
  if (hopsProblem !== null) {
    throw new Error(`Invalid server environment variable: ${hopsProblem}. The server refuses to start misconfigured.`);
  }
}
