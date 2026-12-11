import { pathToFileURL } from 'node:url';
import type { SupabaseClient } from '@supabase/supabase-js';
import { backfillFailed, BACKFILL_PHASES, runDispatchBackfill, type BackfillReport } from '@/lib/dispatch/backfill';
import { isWakeupDispatch, readWakeupConfig } from '@/lib/dispatch/config';
import { createWakeupClient, type WakeupClient } from '@/lib/dispatch/wakeup-client';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

export const USAGE = [
  'usage (from apps/web): node --experimental-transform-types --import ./scripts/ts-loader.mjs scripts/backfill-dispatch.ts [--dry-run] [--batch-size N]',
  'Sets the wake-up alarm of every ready or publishing post, live upload and post image expiry,',
  'connected Instagram or Threads token, and every user with pending metrics. Safe to run again.',
  'Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY; without --dry-run also PUBLISH_DISPATCH=wakeup,',
  'WAKEUP_URL, WAKEUP_API_TOKEN and WAKEUP_SIGNING_SECRET.',
].join('\n');

const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCH_SIZE = 1000;

export interface BackfillArgs {
  dryRun: boolean;
  batchSize: number;
}

export function parseArgs(argv: readonly string[]): BackfillArgs {
  const args: BackfillArgs = { dryRun: false, batchSize: DEFAULT_BATCH_SIZE };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') {
      args.dryRun = true;
    } else if (arg === '--batch-size') {
      const size = Number(argv[index + 1]);
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BATCH_SIZE) {
        throw new Error(`--batch-size takes a whole number from 1 to ${MAX_BATCH_SIZE}`);
      }
      args.batchSize = size;
      index += 1;
    } else {
      throw new Error(`unknown argument ${String(arg)}`);
    }
  }
  return args;
}

export function formatReport(report: BackfillReport, dryRun: boolean): string {
  const lines = BACKFILL_PHASES.map((phase) => {
    const counts = report[phase];
    if (dryRun) return `${phase}: ${counts.found} would be set`;
    return `${phase}: ${counts.found} found, ${counts.scheduled} set, ${counts.cleared} cleared, ${counts.failed} failed`;
  });
  return [dryRun ? 'Dry run: no alarm was changed.' : 'Backfill finished.', ...lines].join('\n');
}

const DRY_RUN_WAKEUP: WakeupClient = {
  set: async () => {
    throw new Error('a dry run changes no alarm');
  },
  cancel: async () => {
    throw new Error('a dry run changes no alarm');
  },
};

export interface BackfillRuntime {
  supabase: () => SupabaseClient;
  wakeup: (env: NodeJS.ProcessEnv) => WakeupClient;
  clock: () => Date;
}

const DEFAULT_RUNTIME: BackfillRuntime = {
  supabase: () => createSupabaseServiceClient(),
  wakeup: (env) => createWakeupClient(readWakeupConfig(env)),
  clock: () => new Date(),
};

export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  log: (line: string) => void,
  runtime: BackfillRuntime = DEFAULT_RUNTIME,
): Promise<number> {
  const args = parseArgs(argv);
  if (!args.dryRun && !isWakeupDispatch(env)) {
    throw new Error('set PUBLISH_DISPATCH=wakeup: alarms only make sense once the deployment answers them');
  }
  const wakeup = args.dryRun ? DRY_RUN_WAKEUP : runtime.wakeup(env);
  const report = await runDispatchBackfill(
    {
      supabase: runtime.supabase(),
      wakeup,
      clock: runtime.clock,
      logger: { warn: (message, metadata) => log(`${message} ${JSON.stringify(metadata ?? {})}`) },
      log,
    },
    args,
  );
  log(formatReport(report, args.dryRun));
  return backfillFailed(report) ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env, console.log).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
      process.exit(2);
    },
  );
}
