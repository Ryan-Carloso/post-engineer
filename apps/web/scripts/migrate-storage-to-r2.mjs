import { pathToFileURL } from 'node:url';
import { USAGE, formatReport, parseArgs, runMigration } from './storage-migration.mjs';

function requireEnv(env, names) {
  const missing = names.filter((name) => (env[name] ?? '').trim() === '');
  if (missing.length > 0) throw new Error(`missing environment: ${missing.join(', ')}`);
}

export async function createClients(env) {
  requireEnv(env, ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']);
  const { createClient } = await import('@supabase/supabase-js');
  const { AwsClient } = await import('aws4fetch');
  const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const aws = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: 's3',
    region: 'auto',
    retries: 0,
  });
  const bucketUrl = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/videos`;
  const urlOf = (key) => `${bucketUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
  const r2 = {
    async head(key) {
      const response = await fetch(await aws.sign(urlOf(key), { method: 'HEAD' }));
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`R2 head failed: HTTP ${response.status}`);
      return { size: Number(response.headers.get('content-length')) };
    },
    async put(key, bytes, contentType) {
      const request = await aws.sign(urlOf(key), {
        method: 'PUT',
        body: bytes,
        headers: { 'Content-Type': contentType, 'Content-Length': String(bytes.byteLength) },
      });
      const response = await fetch(request);
      if (!response.ok) throw new Error(`R2 upload failed: HTTP ${response.status}`);
    },
  };
  return { supabase, r2 };
}

export async function main(argv, env, log) {
  const options = parseArgs(argv);
  const { supabase, r2 } = await createClients(env);
  const report = await runMigration({ supabase, r2, apply: options.apply, deleteSource: options.deleteSource, now: new Date(), log });
  log(formatReport(report, options.apply));
  return report.failed.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env, console.log).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
      process.exit(2);
    },
  );
}
