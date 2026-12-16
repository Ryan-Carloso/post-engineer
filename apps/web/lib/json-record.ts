export type JsonRecord = Record<string, unknown>;

export function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readJsonString(body: JsonRecord, key: string): string | null {
  const value = body[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

export function readJsonRecord(body: JsonRecord, key: string): JsonRecord | null {
  const value = body[key];
  return isJsonRecord(value) ? value : null;
}
