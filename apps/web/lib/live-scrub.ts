import { scrubErrorText, scrubSecretValues } from '@/lib/scrub-error-text';

const RTMP_URL_PATTERN = /rtmps?:\/\/[^\s"'<>]+/gi;
const STREAM_KEY_FIELD_PATTERN =
  /(stream[_-]?key|stream[_-]?name)["']?\s*[:=]\s*["']?([^\s,;"']+)/gi;
const STREAM_URL_FIELD_PATTERN = /(stream[_-]?url|ingestion[_-]?address)["']?\s*[:=]\s*["']?([^\s,;"']+)/gi;

export function scrubLiveSecrets(text: string, secrets: readonly string[] = []): string {
  let cleaned = scrubSecretValues(text);
  for (const secret of secrets) {
    if (secret.length >= 4) cleaned = cleaned.split(secret).join('[redacted]');
  }
  cleaned = cleaned.replace(RTMP_URL_PATTERN, '[redacted-stream-url]');
  cleaned = cleaned.replace(STREAM_KEY_FIELD_PATTERN, '$1=[redacted]');
  cleaned = cleaned.replace(STREAM_URL_FIELD_PATTERN, '$1=[redacted]');
  return cleaned;
}

export function liveErrorMessage(error: unknown, secrets: readonly string[] = []): string {
  const raw = error instanceof Error ? error.message : 'Unknown error';
  return scrubErrorText(scrubLiveSecrets(raw, secrets), 500);
}
