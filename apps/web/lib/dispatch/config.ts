export type PublishDispatchMode = 'interval' | 'wakeup';

export const WAKEUP_REQUIRED_ENV = ['WAKEUP_URL', 'WAKEUP_API_TOKEN', 'WAKEUP_SIGNING_SECRET'] as const;

export interface WakeupConfig {
  url: string;
  apiToken: string;
  signingSecret: string;
}

function trimmed(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? null : value;
}

export function publishDispatchMode(env: NodeJS.ProcessEnv = process.env): PublishDispatchMode {
  return trimmed(env, 'PUBLISH_DISPATCH') === 'wakeup' ? 'wakeup' : 'interval';
}

export function isWakeupDispatch(env: NodeJS.ProcessEnv = process.env): boolean {
  return publishDispatchMode(env) === 'wakeup';
}

export function dispatchEnvProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = trimmed(env, 'PUBLISH_DISPATCH');
  if (raw !== null && raw !== 'wakeup' && raw !== 'interval') {
    return [`PUBLISH_DISPATCH must be "interval" or "wakeup", got "${raw}"`];
  }
  const mode = publishDispatchMode(env);
  if (trimmed(env, 'VERCEL') === '1' && mode !== 'wakeup') {
    return ['PUBLISH_DISPATCH=wakeup is required on Vercel, where no process lives long enough for the interval scheduler'];
  }
  if (mode !== 'wakeup') return [];
  const missing = WAKEUP_REQUIRED_ENV.filter((name) => trimmed(env, name) === null);
  const problems = missing.map((name) => `${name} is required when PUBLISH_DISPATCH=wakeup`);
  const url = trimmed(env, 'WAKEUP_URL');
  if (url !== null && !url.startsWith('https://')) problems.push('WAKEUP_URL must be an https URL');
  return problems;
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end -= 1;
  return value.slice(0, end);
}

export function readWakeupConfig(env: NodeJS.ProcessEnv = process.env): WakeupConfig {
  const url = trimmed(env, 'WAKEUP_URL');
  const apiToken = trimmed(env, 'WAKEUP_API_TOKEN');
  const signingSecret = trimmed(env, 'WAKEUP_SIGNING_SECRET');
  if (url === null || apiToken === null || signingSecret === null) {
    throw new Error(`Wake-up dispatch is not configured: set ${WAKEUP_REQUIRED_ENV.join(', ')}`);
  }
  return { url: stripTrailingSlashes(url), apiToken, signingSecret };
}
