function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charAt(end - 1) === '/') end -= 1;
  return value.slice(0, end);
}

export function normalizeR2Endpoint(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim() ?? '';
  if (trimmed === '') return undefined;
  const stripped = stripTrailingSlashes(trimmed);
  return stripped === '' ? undefined : stripped;
}

export function r2BucketUrl(endpoint: string | undefined, accountId: string | undefined, bucket: string): string {
  const normalized = normalizeR2Endpoint(endpoint);
  if (normalized !== undefined) return `${normalized}/${bucket}`;
  return `https://${accountId ?? ''}.r2.cloudflarestorage.com/${bucket}`;
}

export function r2EndpointOrigin(raw: string | undefined): string | null {
  const normalized = normalizeR2Endpoint(raw);
  if (normalized === undefined) return null;
  try {
    const url = new URL(normalized);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username !== '' || url.password !== '') return null;
    return url.origin;
  } catch {
    return null;
  }
}
