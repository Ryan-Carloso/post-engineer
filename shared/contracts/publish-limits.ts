export const PUBLISH_TITLE_MAX_LENGTH = 100;
export const PUBLISH_DESCRIPTION_MAX_LENGTH = 5000;
export const PUBLISH_CAPTION_MAX_LENGTH = 5000;
export const PUBLISH_TAGS_MAX_COUNT = 15;
export const PUBLISH_TAGS_MAX_TOTAL_LENGTH = 500;
export const PUBLISH_PRIVACY_STATUS_MAX_LENGTH = 20;
export const PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH = 128;
export const PUBLISH_BOARD_ID_MAX_LENGTH = 100;
export const PUBLISH_ACCOUNT_IDS_MAX = 50;
export const PUBLISH_ACCOUNT_ID_MAX_LENGTH = 200;

export function publishTagsTotalLength(tags: readonly string[]): number {
  return tags.join(',').length;
}

export function publishTagsLimitError(field: string, tags: readonly string[]): string | null {
  if (tags.length > PUBLISH_TAGS_MAX_COUNT) {
    return `${field} accepts at most ${PUBLISH_TAGS_MAX_COUNT} tags.`;
  }
  if (publishTagsTotalLength(tags) > PUBLISH_TAGS_MAX_TOTAL_LENGTH) {
    return `${field} must be at most ${PUBLISH_TAGS_MAX_TOTAL_LENGTH} characters in total.`;
  }
  return null;
}

export function repeatedAccountId(ids: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const id of ids) {
    const trimmed = id.trim();
    if (seen.has(trimmed)) return trimmed;
    seen.add(trimmed);
  }
  return null;
}

export function publishAccountIdsLimitError(field: string, ids: readonly string[]): string | null {
  if (ids.length > PUBLISH_ACCOUNT_IDS_MAX) {
    return `${field} accepts at most ${PUBLISH_ACCOUNT_IDS_MAX} accounts.`;
  }
  if (ids.some((id) => id.trim().length > PUBLISH_ACCOUNT_ID_MAX_LENGTH)) {
    return `${field} entries must be at most ${PUBLISH_ACCOUNT_ID_MAX_LENGTH} characters.`;
  }
  if (repeatedAccountId(ids) !== null) {
    return `${field} must not repeat an account id.`;
  }
  return null;
}
