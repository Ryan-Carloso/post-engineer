import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const USAGE = `usage:
  node apps/web/scripts/access.mjs grant --email <email> --until <ISO date>
  node apps/web/scripts/access.mjs revoke --email <email>`;

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = { command, email: null, until: null };
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--email' || arg === '--until') {
      const value = rest[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${arg} needs a value`);
      }
      options[arg.slice(2)] = value;
      index += 1;
      continue;
    }
    throw new Error(`unknown argument: ${arg}`);
  }
  if (command === 'grant') {
    if (options.email === null) throw new Error('grant needs --email');
    const until = Date.parse(options.until ?? '');
    if (Number.isNaN(until)) throw new Error('grant needs --until as an ISO date');
  } else if (command === 'revoke') {
    if (options.email === null) throw new Error('revoke needs --email');
  } else {
    throw new Error(USAGE);
  }
  return options;
}

export function readEnv(env) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (url === undefined || url === '') throw new Error('NEXT_PUBLIC_SUPABASE_URL is not defined');
  if (serviceKey === undefined || serviceKey === '') throw new Error('SUPABASE_SERVICE_ROLE_KEY is not defined');
  return { url, serviceKey };
}

export async function loadEnvFile(root) {
  const path = join(root, 'apps/web/.env');
  const values = {};
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return values;
  }
  for (const line of text.split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match !== null) values[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
  return values;
}

async function resolveUserIdByEmail(supabase, email) {
  let page = 1;
  for (;;) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`user lookup failed: ${error.message}`);
    const match = data.users.find((user) => (user.email ?? '').toLowerCase() === email.toLowerCase());
    if (match !== undefined) return match.id;
    if (data.users.length < 200) return null;
    page += 1;
  }
}

export async function run(argv, deps) {
  const options = parseArgs(argv);
  const { supabase, log, now = () => new Date() } = deps;

  if (options.command === 'grant') {
    const until = new Date(options.until);
    if (Number.isNaN(until.getTime()) || until.getTime() <= now().getTime()) {
      throw new Error(`grant --until ${options.until} must be a valid future date; use revoke to end access now`);
    }
    const userId = await resolveUserIdByEmail(supabase, options.email);
    if (userId === null) throw new Error(`no user with email ${options.email}`);
    const { data, error } = await supabase
      .from('user_profiles')
      .upsert({ id: userId, access_until: until.toISOString() }, { onConflict: 'id' })
      .select('id, access_until');
    if (error) throw new Error(`grant failed: ${error.message}`);
    if (data === null || data.length === 0) throw new Error(`grant failed: no profile for ${options.email}`);
    const storedRaw = data[0].access_until;
    const stored = typeof storedRaw === 'string' ? new Date(storedRaw) : null;
    if (stored === null || Number.isNaN(stored.getTime()) || stored.getTime() !== until.getTime()) {
      throw new Error(
        `grant failed: stored access_until ${String(storedRaw)} does not match requested ${until.toISOString()}`,
      );
    }
    log(`granted ${options.email} access until ${stored.toISOString()}`);
    return { updated: 1 };
  }

  const userId = await resolveUserIdByEmail(supabase, options.email);
  if (userId === null) throw new Error(`no user with email ${options.email}`);
  const { error } = await supabase.rpc('revoke_access', { p_user_id: userId });
  if (error) throw new Error(`revoke failed: ${error.message}`);
  log(`revoked ${options.email} at ${now().toISOString()}`);
  return { updated: 1 };
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
  const env = deps.env ?? { ...(await loadEnvFile(root)), ...process.env };
  const { url, serviceKey } = readEnv(env);
  const createClient = deps.createClient ?? (await import('@supabase/supabase-js')).createClient;
  const log = deps.log ?? ((line) => console.log(line));
  const result = await run(argv, {
    supabase: createClient(url, serviceKey, { auth: { persistSession: false } }),
    log,
  });
  log(`accounts updated: ${result.updated}`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
