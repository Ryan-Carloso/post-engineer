import 'server-only';

import { AwsClient } from 'aws4fetch';

export const R2_MEDIA_BUCKET = 'videos';

const R2_ENV = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'] as const;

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

export function r2Config(bucket: string = R2_MEDIA_BUCKET): R2Config {
  const values = new Map<string, string>();
  const missing: string[] = [];
  for (const name of R2_ENV) {
    const value = process.env[name]?.trim();
    if (value === undefined || value === '') missing.push(name);
    else values.set(name, value);
  }
  const accountId = values.get('R2_ACCOUNT_ID');
  const accessKeyId = values.get('R2_ACCESS_KEY_ID');
  const secretAccessKey = values.get('R2_SECRET_ACCESS_KEY');
  if (accountId === undefined || accessKeyId === undefined || secretAccessKey === undefined) {
    throw new R2NotConfiguredError(missing);
  }
  return {
    client: new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto', retries: 0 }),
    bucketUrl: `https://${accountId}.r2.cloudflarestorage.com/${bucket}`,
  };
}

export function r2ObjectUrl(bucketUrl: string, key: string): string {
  return `${bucketUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

export async function presignR2Get(key: string, ttlSeconds: number): Promise<string> {
  const { client, bucketUrl } = r2Config();
  const signed = await client.sign(`${r2ObjectUrl(bucketUrl, key)}?X-Amz-Expires=${ttlSeconds}`, {
    method: 'GET',
    aws: { signQuery: true },
  });
  return signed.url;
}
