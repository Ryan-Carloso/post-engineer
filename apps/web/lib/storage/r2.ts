import 'server-only';

import { AwsClient } from 'aws4fetch';
import { normalizeR2Endpoint, r2BucketUrl } from '@/lib/storage/r2-endpoint';

export const R2_MEDIA_BUCKET = 'videos';

export class R2NotConfiguredError extends Error {
  constructor(missing: readonly string[]) {
    super(`R2 storage is not configured; missing ${missing.join(', ')}`);
    this.name = 'R2NotConfiguredError';
  }
}

export interface R2Config {
  client: AwsClient;
  bucketUrl: string;
}

function trimmedEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

export function r2Config(bucket: string = R2_MEDIA_BUCKET): R2Config {
  const endpoint = normalizeR2Endpoint(process.env.R2_ENDPOINT);
  const accountId = trimmedEnv('R2_ACCOUNT_ID');
  const accessKeyId = trimmedEnv('R2_ACCESS_KEY_ID');
  const secretAccessKey = trimmedEnv('R2_SECRET_ACCESS_KEY');
  const missing: string[] = [];
  if (endpoint === undefined && accountId === undefined) missing.push('R2_ACCOUNT_ID');
  if (accessKeyId === undefined) missing.push('R2_ACCESS_KEY_ID');
  if (secretAccessKey === undefined) missing.push('R2_SECRET_ACCESS_KEY');
  if (missing.length > 0 || accessKeyId === undefined || secretAccessKey === undefined) {
    throw new R2NotConfiguredError(missing);
  }
  return {
    client: new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto', retries: 0 }),
    bucketUrl: r2BucketUrl(endpoint, accountId, bucket),
  };
}

export function r2ObjectUrl(bucketUrl: string, key: string): string {
  return `${bucketUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

export async function presignR2Get(key: string, ttlSeconds: number, signedAt: Date = new Date()): Promise<string> {
  const { client, bucketUrl } = r2Config();
  const signed = await client.sign(`${r2ObjectUrl(bucketUrl, key)}?X-Amz-Expires=${ttlSeconds}`, {
    method: 'GET',
    aws: { signQuery: true, datetime: signedAt.toISOString().replace(/[:-]|\.\d{3}/g, '') },
  });
  return signed.url;
}
