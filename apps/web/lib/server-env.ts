import { dispatchEnvProblems } from '@/lib/dispatch/config';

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

export function assertServerEnv(env: NodeJS.ProcessEnv = process.env): void {
  const missing = missingServerEnv(env);
  if (missing.length > 0) {
    throw new Error(
      `Missing required server environment variables: ${missing.join(', ')}. ` +
        'Set them in the environment (see apps/web/.env.example) and redeploy; the server refuses to start misconfigured.',
    );
  }
  const dispatch = dispatchEnvProblems(env);
  if (dispatch.length > 0) {
    throw new Error(`Invalid publish dispatch configuration: ${dispatch.join('; ')}. The server refuses to start misconfigured.`);
  }
}
