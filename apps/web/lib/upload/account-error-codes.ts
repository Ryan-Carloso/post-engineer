export const USER_ACCOUNT_ERROR_CODES = [
  'email_not_verified',
  'token_expired',
  'token_missing',
  'disconnected',
  'account_suspended',
  'insufficient_scopes',
  'invalid_site_url',
  'permission_denied',
  'provider_unavailable',
  'provider_plan_required',
  'provider_app_trial',
  'publication_permission_denied',
  'publication_not_found',
] as const;

export type UserAccountErrorCode = (typeof USER_ACCOUNT_ERROR_CODES)[number];

export type UploadAccountErrorCode =
  | UserAccountErrorCode
  | 'transient'
  | 'upload_limit'
  | 'rc_quota'
  | 'content_rejected'
  | 'publish_rejected'
  | 'publish_in_progress'
  | 'publish_unknown'
  | 'endpoint_unavailable';

export function isUserAccountErrorCode(code: string): code is UserAccountErrorCode {
  return USER_ACCOUNT_ERROR_CODES.some((known) => known === code);
}
