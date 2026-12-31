export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

export const USAGE = `usage (dry run by default, nothing is written or deleted):
  node apps/web/scripts/migrate-storage-to-r2.mjs
  node apps/web/scripts/migrate-storage-to-r2.mjs --apply
  node apps/web/scripts/migrate-storage-to-r2.mjs --apply --delete-source

needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY.

  --apply          copy objects to R2 and delete the legacy engine archives
  --delete-source  after a copy is verified by size, delete the Supabase copy (needs --apply)

objects larger than ${MAX_UPLOAD_BYTES} bytes (the maximum upload size) that are not already in R2 are reported failed and skipped, never downloaded`;

const COPIED_BUCKETS = ['personas', 'uploads', 'videos'];
const ENGINE_ARCHIVE = /^[^/]+\/[^/]+\/[^/]+\/final-1\.mp4$/;
const DIRECT_UPLOAD = /^[^/]+\/direct-uploads\/[^/]+$/;
const LIVE_SLOT_STATUSES = ['pending', 'generating', 'ready', 'publishing'];
const PAGE_SIZE = 100;

export function parseArgs(argv) {
  const options = { apply: false, deleteSource: false };
  for (const arg of argv) {
    if (arg === '--apply') options.apply = true;
    else if (arg === '--delete-source') options.deleteSource = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (options.deleteSource && !options.apply) throw new Error('--delete-source needs --apply');
  return options;
}

export function r2KeyFor(bucket, path) {
  if (!COPIED_BUCKETS.includes(bucket)) throw new Error(`unknown bucket ${bucket}`);
  return bucket === 'videos' ? path : `${bucket}/${path}`;
}

export function classifyVideosObject(path) {
  if (DIRECT_UPLOAD.test(path)) return 'direct-upload';
  if (ENGINE_ARCHIVE.test(path)) return 'engine-archive';
  return 'other';
}

export function findOrphanedUploads(paths, slots, now) {
  const live = new Set();
  const referenced = new Set();
  for (const slot of slots) {
    if (typeof slot.media_ref !== 'string') continue;
    referenced.add(slot.media_ref);
    const keepsMedia = typeof slot.media_expires_at === 'string' && Date.parse(slot.media_expires_at) > now.getTime();
    if (LIVE_SLOT_STATUSES.includes(slot.status) || keepsMedia) live.add(slot.media_ref);
  }
  return {
    orphans: paths.filter((path) => !referenced.has(path)),
    finishedOnly: paths.filter((path) => referenced.has(path) && !live.has(path)),
  };
}

export async function listAllObjects(storage, bucket) {
  const objects = [];
  const folders = [''];
  while (folders.length > 0) {
    const prefix = folders.pop();
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await storage.from(bucket).list(prefix, { limit: PAGE_SIZE, offset });
      if (error) throw new Error(`listing ${bucket}/${prefix} failed: ${error.message}`);
      for (const entry of data) {
        const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
        if (entry.id === null || entry.id === undefined) folders.push(path);
        else objects.push({ path, size: Number(entry.metadata?.size ?? 0), contentType: entry.metadata?.mimetype ?? 'application/octet-stream' });
      }
      if (data.length < PAGE_SIZE) break;
    }
  }
  return objects;
}

async function copyObject({ supabase, r2, bucket, object, apply, deleteSource }) {
  const key = r2KeyFor(bucket, object.path);
  const existing = await r2.head(key);
  if (existing !== null && existing.size === object.size) {
    if (apply && deleteSource) await removeSource(supabase, bucket, object.path);
    return apply && deleteSource ? 'already-in-r2-source-deleted' : 'already-in-r2';
  }
  if (object.size > MAX_UPLOAD_BYTES) {
    throw new Error(`object ${bucket}/${object.path} is ${object.size} bytes, above the maximum upload size of ${MAX_UPLOAD_BYTES} bytes`);
  }
  if (!apply) return 'would-copy';
  const { data, error } = await supabase.storage.from(bucket).download(object.path);
  if (error) throw new Error(`download ${bucket}/${object.path} failed: ${error.message}`);
  await r2.put(key, new Uint8Array(await data.arrayBuffer()), object.contentType);
  const stored = await r2.head(key);
  if (stored === null || stored.size !== object.size) throw new Error(`copy of ${bucket}/${object.path} did not verify`);
  if (deleteSource) {
    await removeSource(supabase, bucket, object.path);
    return 'copied-source-deleted';
  }
  return 'copied';
}

async function removeSource(supabase, bucket, path) {
  const { error } = await supabase.storage.from(bucket).remove([path]);
  if (error) throw new Error(`delete ${bucket}/${path} failed: ${error.message}`);
}

async function loadImageSlots(supabase) {
  const { data, error } = await supabase.from('scheduled_posts').select('media_ref, status, media_expires_at').eq('media_kind', 'image');
  if (error) throw new Error(`reading scheduled_posts failed: ${error.message}`);
  return data ?? [];
}

export async function runMigration({ supabase, r2, apply, deleteSource, now, log }) {
  const report = { copied: [], failed: [], engineArchives: [], unknown: [], orphans: [], finishedOnly: [] };
  for (const bucket of COPIED_BUCKETS) {
    const objects = await listAllObjects(supabase.storage, bucket);
    log(`${bucket}: ${objects.length} objects`);
    for (const object of objects) {
      const kind = bucket === 'videos' ? classifyVideosObject(object.path) : 'copy';
      try {
        if (kind === 'engine-archive') {
          if (apply) await removeSource(supabase, bucket, object.path);
          report.engineArchives.push({ path: object.path, size: object.size, action: apply ? 'deleted' : 'would-delete' });
        } else if (kind === 'other') {
          report.unknown.push(object.path);
        } else {
          const action = await copyObject({ supabase, r2, bucket, object, apply, deleteSource });
          report.copied.push({ bucket, path: object.path, size: object.size, action });
        }
      } catch (error) {
        report.failed.push({ bucket, path: object.path, error: error instanceof Error ? error.message : String(error) });
      }
    }
    if (bucket === 'uploads') {
      const slots = await loadImageSlots(supabase);
      const found = findOrphanedUploads(objects.map((object) => object.path), slots, now);
      report.orphans = found.orphans;
      report.finishedOnly = found.finishedOnly;
    }
  }
  return report;
}

export function formatReport(report, apply) {
  const lines = [apply ? 'APPLIED' : 'DRY RUN (nothing written or deleted; pass --apply)'];
  const tally = new Map();
  for (const item of report.copied) tally.set(item.action, (tally.get(item.action) ?? 0) + 1);
  for (const [action, count] of tally) lines.push(`${action}: ${count}`);
  const archiveBytes = report.engineArchives.reduce((sum, item) => sum + item.size, 0);
  lines.push(`legacy engine archives ${apply ? 'deleted' : 'to delete'}: ${report.engineArchives.length} (${archiveBytes} bytes)`);
  for (const item of report.engineArchives) lines.push(`  ${item.action} videos/${item.path}`);
  lines.push(`videos objects of no known kind (left alone): ${report.unknown.length}`);
  for (const path of report.unknown) lines.push(`  videos/${path}`);
  lines.push(`uploads objects no slot references (orphans, left alone): ${report.orphans.length}`);
  for (const path of report.orphans) lines.push(`  uploads/${path}`);
  lines.push(`uploads objects only finished slots reference (left alone): ${report.finishedOnly.length}`);
  for (const path of report.finishedOnly) lines.push(`  uploads/${path}`);
  lines.push(`failures: ${report.failed.length}`);
  for (const item of report.failed) lines.push(`  ${item.bucket}/${item.path}: ${item.error}`);
  return lines.join('\n');
}
