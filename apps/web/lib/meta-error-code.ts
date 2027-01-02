export function readMetaErrorCode(body: unknown): number | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const error = (body as Record<string, unknown>).error;
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as Record<string, unknown>).code;
  return typeof code === 'number' && Number.isFinite(code) ? code : undefined;
}

export function readMetaErrorSubcode(body: unknown): number | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const error = (body as Record<string, unknown>).error;
  if (typeof error !== 'object' || error === null) return undefined;
  const subcode = (error as Record<string, unknown>).error_subcode;
  return typeof subcode === 'number' && Number.isFinite(subcode) ? subcode : undefined;
}

const FACEBOOK_AI_LABEL_UNSUPPORTED_POST = /unsupported post request|does not support this operation/i;
const FACEBOOK_AI_LABEL_DEPRECATED_STATUSES = /singular statuses API is deprecated/i;
const FACEBOOK_AI_LABEL_LOOKUP_MISSING_POST_ID = /Tried accessing nonexisting field \(post_id\)/i;

export function isUnsupportedFacebookAiLabelError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as Record<string, unknown>;
  if (record.name !== 'FacebookError' || typeof record.message !== 'string') return false;
  if (record.message.includes('FACEBOOK_AI_LABEL_LOOKUP_FAILED')) {
    return record.providerCode === 100 && FACEBOOK_AI_LABEL_LOOKUP_MISSING_POST_ID.test(record.message);
  }
  if (!record.message.includes('FACEBOOK_AI_LABEL_FAILED')) return false;
  if (record.aiLabelUnsupported === true) return true;
  if (record.providerCode === 3) return true;
  if (record.providerCode === 12) return FACEBOOK_AI_LABEL_DEPRECATED_STATUSES.test(record.message);
  return record.providerCode === 100 && record.providerSubcode === 33 && FACEBOOK_AI_LABEL_UNSUPPORTED_POST.test(record.message);
}

export function isPermanentFacebookInsightsError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as Record<string, unknown>;
  if (record.name !== 'FacebookError' || typeof record.message !== 'string') return false;
  if (record.providerCode === 100) {
    return record.message.includes('video_insights') && /nonexist/i.test(record.message);
  }
  if (record.providerCode === 200 && record.message.includes('read_insights')) return true;
  return record.message.includes('reference-PAGES_ACCESS');
}
