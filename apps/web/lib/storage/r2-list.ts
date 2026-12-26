import 'server-only';

import { r2Config } from '@/lib/storage/r2';

const LIST_TIMEOUT_MS = 15_000;
const NAMED_ENTITIES = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]]);

function decodeEntity(entity: string, body: string): string {
  const named = NAMED_ENTITIES.get(body);
  if (named !== undefined) return named;
  const numeric = /^#(?:x([0-9a-f]+)|(\d+))$/i.exec(body);
  if (numeric === null) throw new Error(`R2 list returned an unknown XML entity: ${entity}`);
  return String.fromCodePoint(numeric[1] === undefined ? Number(numeric[2]) : Number.parseInt(numeric[1], 16));
}

function decodeXml(text: string): string {
  return text.replace(/&([^;&]*);?/g, decodeEntity);
}

function isKeyInside(key: string, prefix: string): boolean {
  return key.startsWith(prefix) && !key.split('/').some((segment) => segment === '.' || segment === '..');
}

export function parseR2Listing(xml: string, prefix: string): string[] {
  const keys = [...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map((match) => decodeXml(match[1]));
  const keyCount = /<KeyCount>(\d+)<\/KeyCount>/.exec(xml)?.[1];
  if (keyCount === undefined || Number(keyCount) !== keys.length) {
    throw new Error(`R2 list is unreadable: KeyCount ${keyCount ?? 'missing'}, ${keys.length} keys parsed`);
  }
  if (keys.length === 0 && /<IsTruncated>true<\/IsTruncated>/.test(xml)) {
    throw new Error('R2 list is unreadable: a truncated page has no keys');
  }
  if (!keys.every((key) => isKeyInside(key, prefix))) throw new Error('R2 list returned a key outside the prefix');
  return keys;
}

export async function listR2Page(prefix: string): Promise<string[]> {
  const { client, bucketUrl } = r2Config();
  const url = `${bucketUrl}?list-type=2&max-keys=1000&prefix=${encodeURIComponent(prefix)}`;
  const response = await fetch(await client.sign(url), { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`R2 list failed: HTTP ${response.status}`);
  }
  return parseR2Listing(await response.text(), prefix);
}
