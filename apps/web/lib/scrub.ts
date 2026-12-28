const SECRET_KEY_PATTERN =
  /password|passwd|secret|token|authorization|auth\b|api[-_]?key|bearer|credential|private[-_]?key|session/i;

const REDACTED = '[redacted]';

const MAX_SCRUB_DEPTH = 5;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function scrubSecrets(metadata: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const scrubbed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (SECRET_KEY_PATTERN.test(key)) {
      scrubbed[key] = REDACTED;
    } else if (depth < MAX_SCRUB_DEPTH && isPlainRecord(value)) {
      scrubbed[key] = scrubSecrets(value, depth + 1);
    } else if (depth < MAX_SCRUB_DEPTH && Array.isArray(value)) {
      scrubbed[key] = value.map((item) => {
        if (isPlainRecord(item)) return scrubSecrets(item, depth + 1);
        if (typeof item === 'string') return redactCredentialFragments(item);
        return item;
      });
    } else if (typeof value === 'string') {
      scrubbed[key] = redactCredentialFragments(value);
    } else if (value instanceof Error) {
      scrubbed[key] = { message: value.message, name: value.name };
    } else if (value instanceof Date) {
      scrubbed[key] = value.toISOString();
    } else {
      scrubbed[key] = value;
    }
  }
  return scrubbed;
}

const URL_PATTERN = /https?:\/\/[^\s"'<>]+/gi;
const UPLOAD_SESSION_QUERY_KEYS = new Set([
  'upload_id',
  'uploadid',
  'upload_protocol',
  'x-amz-signature',
  'x-amz-credential',
  'x-goog-signature',
  'x-goog-credential',
  'signature',
  'sig',
]);
const UPLOAD_SESSION_PATH_MARKERS = ['/upload/', '/dms-uploads/', '/mediaupload/', '/files/'];
export const UPLOAD_URL_PLACEHOLDER = '[upload-url]';

function isUploadSessionUrl(candidate: string): boolean {
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return false;
  }
  for (const key of url.searchParams.keys()) {
    if (UPLOAD_SESSION_QUERY_KEYS.has(key.toLowerCase())) return true;
  }
  if (url.searchParams.get('uploadType') === 'resumable') return true;
  const path = url.pathname.toLowerCase();
  return UPLOAD_SESSION_PATH_MARKERS.some((marker) => path.includes(marker));
}

export function redactUploadSessionUrls(text: string): string {
  return text.replace(URL_PATTERN, (match) => (isUploadSessionUrl(match) ? UPLOAD_URL_PLACEHOLDER : match));
}

export function redactCredentialFragments(text: string): string {
  return redactUploadSessionUrls(text)
    .replace(/\bBearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|token)=)[^\s&]+/gi, '$1[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}/g, '[redacted]');
}
