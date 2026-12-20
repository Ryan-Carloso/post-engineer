import { DISCORD_INVITE_URL } from '@/lib/public-links';

export const ERROR_CODES = {
  PERSONA_NOT_FOUND: 'PERSONA_NOT_FOUND',
  PERSONA_ACCESS_DENIED: 'PERSONA_ACCESS_DENIED',
  PERSONA_SCOPE_DENIED: 'PERSONA_SCOPE_DENIED',
  SOCIAL_ACCOUNT_NOT_OWNED: 'SOCIAL_ACCOUNT_NOT_OWNED',
  INVALID_PROVIDER_ACCOUNT: 'INVALID_PROVIDER_ACCOUNT',
  NO_CONNECTED_ACCOUNTS: 'NO_CONNECTED_ACCOUNTS',
  ACCOUNT_NOT_BOUND_TO_PERSONA: 'ACCOUNT_NOT_BOUND_TO_PERSONA',
  PERSONA_NO_BOUND_ACCOUNTS: 'PERSONA_NO_BOUND_ACCOUNTS',
  SCHEDULE_OUT_OF_RANGE: 'SCHEDULE_OUT_OF_RANGE',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  BETA_ACCESS_REQUIRED: 'BETA_ACCESS_REQUIRED',
  MONTHLY_POST_LIMIT_REACHED: 'MONTHLY_POST_LIMIT_REACHED',
  SLOT_EXPIRED: 'SLOT_EXPIRED',
  SLOT_NOT_RETRYABLE: 'SLOT_NOT_RETRYABLE',
  SLOT_NOT_REPLACEABLE: 'SLOT_NOT_REPLACEABLE',
  NATIVE_FROZEN: 'NATIVE_FROZEN',
  NATIVE_EDIT_REFUSED: 'NATIVE_EDIT_REFUSED',
  NATIVE_EDIT_UNAUTHORIZED: 'NATIVE_EDIT_UNAUTHORIZED',
  NATIVE_REMOVAL_FAILED: 'NATIVE_REMOVAL_FAILED',
  NATIVE_CANCEL_FAILED: 'NATIVE_CANCEL_FAILED',
  NATIVE_OPEN_ON_NETWORK: 'NATIVE_OPEN_ON_NETWORK',
  NATIVE_NOT_SCHEDULED: 'NATIVE_NOT_SCHEDULED',
  MEDIA_EXPIRED: 'MEDIA_EXPIRED',
  BLUESKY_CREDENTIAL_REJECTED: 'BLUESKY_CREDENTIAL_REJECTED',
  THREESPEAK_CREDENTIAL_REJECTED: 'THREESPEAK_CREDENTIAL_REJECTED',
  WORDPRESS_INVALID_URL: 'WORDPRESS_INVALID_URL',
  WORDPRESS_REQUIRES_HTTPS: 'WORDPRESS_REQUIRES_HTTPS',
  WORDPRESS_SITE_UNREACHABLE: 'WORDPRESS_SITE_UNREACHABLE',
  WORDPRESS_REST_DISABLED: 'WORDPRESS_REST_DISABLED',
  WORDPRESS_CREDENTIAL_REJECTED: 'WORDPRESS_CREDENTIAL_REJECTED',
  WORDPRESS_PERMISSION_DENIED: 'WORDPRESS_PERMISSION_DENIED',
  WORDPRESS_UNSAFE_HOST: 'WORDPRESS_UNSAFE_HOST',
  WORDPRESS_INVALID_REST_LINK: 'WORDPRESS_INVALID_REST_LINK',
  WORDPRESS_CROSS_ORIGIN_REDIRECT: 'WORDPRESS_CROSS_ORIGIN_REDIRECT',
  WORDPRESS_PORT_BLOCKED: 'WORDPRESS_PORT_BLOCKED',
  WORDPRESS_CONNECT_FAILED: 'WORDPRESS_CONNECT_FAILED',
  TELEGRAM_TOKEN_REJECTED: 'TELEGRAM_TOKEN_REJECTED',
  TELEGRAM_CHAT_NOT_FOUND: 'TELEGRAM_CHAT_NOT_FOUND',
  TELEGRAM_CHAT_KIND_MISMATCH: 'TELEGRAM_CHAT_KIND_MISMATCH',
  TELEGRAM_BOT_NOT_MEMBER: 'TELEGRAM_BOT_NOT_MEMBER',
  TELEGRAM_BOT_CANNOT_POST: 'TELEGRAM_BOT_CANNOT_POST',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  IMAGE_PROVIDER_UNSUPPORTED: 'IMAGE_PROVIDER_UNSUPPORTED',
  VIDEO_UPLOAD_CONSUMED: 'VIDEO_UPLOAD_CONSUMED',
  IDEMPOTENCY_KEY_CONSUMED: 'IDEMPOTENCY_KEY_CONSUMED',
  VIDEO_UPLOAD_SCHEDULED: 'VIDEO_UPLOAD_SCHEDULED',
  PROMPT_NOT_FOUND: 'PROMPT_NOT_FOUND',
  PROMPT_SLUG_TAKEN: 'PROMPT_SLUG_TAKEN',
  PROMPT_VERSION_NOT_FOUND: 'PROMPT_VERSION_NOT_FOUND',
  PROMPT_VERSION_CONFLICT: 'PROMPT_VERSION_CONFLICT',
  SCRIPT_NOT_FOUND: 'SCRIPT_NOT_FOUND',
  SCRIPT_STATE_CONFLICT: 'SCRIPT_STATE_CONFLICT',
  SCRIPT_SOURCE_UNVERIFIED: 'SCRIPT_SOURCE_UNVERIFIED',
  PERSONA_MEMORY_NOT_FOUND: 'PERSONA_MEMORY_NOT_FOUND',
  PERSONA_MEMORY_LIMIT_REACHED: 'PERSONA_MEMORY_LIMIT_REACHED',
  PIPELINE_ITEM_NOT_FOUND: 'PIPELINE_ITEM_NOT_FOUND',
  PIPELINE_ITEM_CONFLICT: 'PIPELINE_ITEM_CONFLICT',
  PIPELINE_NOT_FOUND: 'PIPELINE_NOT_FOUND',
  LIVE_SESSION_NOT_FOUND: 'LIVE_SESSION_NOT_FOUND',
  LIVE_ALREADY_ACTIVE: 'LIVE_ALREADY_ACTIVE',
  LIVE_PAIRING_INVALID: 'LIVE_PAIRING_INVALID',
  LIVE_SESSION_ENDED: 'LIVE_SESSION_ENDED',
  LIVE_DESTINATION_NOT_READY: 'LIVE_DESTINATION_NOT_READY',
  LIVE_ACCOUNT_NOT_FOUND: 'LIVE_ACCOUNT_NOT_FOUND',
  BROWSER_SESSION_REQUIRED: 'BROWSER_SESSION_REQUIRED',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  PERSONA_NOT_FOUND: 'Persona does not exist or is not accessible.',
  PERSONA_ACCESS_DENIED: 'You do not have access to this persona.',
  PERSONA_SCOPE_DENIED: 'This API key cannot access the selected persona.',
  SOCIAL_ACCOUNT_NOT_OWNED: 'Selected {provider} account does not belong to this user.',
  INVALID_PROVIDER_ACCOUNT: 'Selected account cannot be used with this provider.',
  NO_CONNECTED_ACCOUNTS: 'No connected {provider} account found.',
  ACCOUNT_NOT_BOUND_TO_PERSONA: 'Selected {provider} account is not bound to this persona.',
  PERSONA_NO_BOUND_ACCOUNTS: 'This persona has no accounts bound. Bind at least one account before scheduling.',
  SCHEDULE_OUT_OF_RANGE: 'Publishing must be scheduled between {minHours} hours and {maxDays} days from now.',
  VALIDATION_FAILED: 'Request validation failed.',
  BETA_ACCESS_REQUIRED: `This account has no active access window, so it cannot publish yet. Request access on the Discord: ${DISCORD_INVITE_URL}`,
  MONTHLY_POST_LIMIT_REACHED: 'This account published its {limit} beta posts for this month. Publishing reopens on the first day of next month (UTC).',
  SLOT_EXPIRED: 'The scheduled time for this post has passed. Move it to a new time.',
  SLOT_NOT_RETRYABLE: 'Only a failed or partly failed post can be retried.',
  SLOT_NOT_REPLACEABLE: 'Only a failed or expired post can have its media replaced.',
  NATIVE_FROZEN: 'This post is about to publish on {network} and can no longer be changed.',
  NATIVE_EDIT_REFUSED:
    '{network} could not change the scheduled post ({reason}). Nothing was changed: try again in a moment.',
  NATIVE_EDIT_UNAUTHORIZED:
    '{network} refused the change because the account connection is not usable ({reason}). Reconnect {network}, then edit the post again.',
  NATIVE_REMOVAL_FAILED:
    'The scheduled post could not be removed from {network} ({reason}). Nothing was changed: try again in a moment.',
  NATIVE_CANCEL_FAILED:
    'The scheduled post is still live on {network} ({reason}), so this post was not deleted. Remove it on {network} or try again.',
  NATIVE_OPEN_ON_NETWORK:
    '{network} will not let this app remove the scheduled post. Open it on {network} to remove it there.',
  NATIVE_NOT_SCHEDULED: 'This account has no post scheduled on {network}.',
  MEDIA_EXPIRED: 'The media of this post expired. Schedule the post again.',
  BLUESKY_CREDENTIAL_REJECTED: 'Invalid Bluesky handle or app password.',
  THREESPEAK_CREDENTIAL_REJECTED: 'Invalid Hive username or posting key.',
  WORDPRESS_INVALID_URL: 'Enter a valid WordPress site URL (for example https://example.com or https://example.com/blog).',
  WORDPRESS_REQUIRES_HTTPS: 'WordPress requires HTTPS. Use an https:// site URL: Application Passwords are never sent over HTTP.',
  WORDPRESS_SITE_UNREACHABLE: 'Could not reach the WordPress REST API at this site. Check the site URL and try again.',
  WORDPRESS_REST_DISABLED: 'The WordPress REST API was not found at this site. Check the site URL and that the REST API is enabled and not blocked by a plugin or security rule.',
  WORDPRESS_CREDENTIAL_REJECTED: 'WordPress rejected the username or Application Password. Check the credentials and remove spaces from the Application Password.',
  WORDPRESS_PERMISSION_DENIED: 'This WordPress user does not have permission to publish posts and upload media. Use an Author, Editor or Administrator account.',
  WORDPRESS_UNSAFE_HOST: 'That WordPress site address points to a private or unsafe network address and cannot be contacted.',
  WORDPRESS_INVALID_REST_LINK: 'The site advertised an invalid WordPress REST API link. Check the site URL and try again.',
  WORDPRESS_CROSS_ORIGIN_REDIRECT: 'The WordPress site redirected to another domain. Credentials are never forwarded to a different site; check the site URL.',
  WORDPRESS_PORT_BLOCKED: 'WordPress sites must use the standard HTTPS port (443).',
  WORDPRESS_CONNECT_FAILED: 'Could not connect the WordPress account.',
  TELEGRAM_TOKEN_REJECTED: 'Telegram rejected the bot token. Copy a fresh token from @BotFather and try again.',
  TELEGRAM_CHAT_NOT_FOUND: 'Telegram could not find that chat. Check the chat ID or @username and that the bot was added to it.',
  TELEGRAM_CHAT_KIND_MISMATCH: 'That chat is a {actual}, not a {expected}. Pick {actual} in the setup and try again.',
  TELEGRAM_BOT_NOT_MEMBER: 'The bot is not a member of that chat. Add it in Telegram first, then try again.',
  TELEGRAM_BOT_CANNOT_POST:
    'The bot cannot post there yet. Make it an administrator who can post (channel) or allow it to send messages (group), then try again.',
  INTERNAL_ERROR: 'Something went wrong. Please try again later.',
  IMAGE_PROVIDER_UNSUPPORTED: 'Images can only be published to Instagram, Bluesky, LinkedIn, Threads, Facebook, Pinterest, Telegram and WordPress.',
  VIDEO_UPLOAD_CONSUMED: 'This video upload was already used. Upload it again to publish.',
  IDEMPOTENCY_KEY_CONSUMED:
    'This idempotency key belongs to a schedule that was deleted. Send the request again with a new idempotency key.',
  VIDEO_UPLOAD_SCHEDULED:
    'This video upload is already scheduled. An upload publishes once: schedule it to every network in one call, or upload it again.',
  PROMPT_NOT_FOUND: 'Unknown prompt slug.',
  PROMPT_SLUG_TAKEN: 'Another public prompt already uses this prompt address.',
  PROMPT_VERSION_NOT_FOUND: 'Unknown prompt version.',
  PROMPT_VERSION_CONFLICT: 'The prompt changed since you loaded it. Reload and try again.',
  SCRIPT_NOT_FOUND: 'Unknown script.',
  SCRIPT_STATE_CONFLICT: 'The script is not in a state that allows this change.',
  SCRIPT_SOURCE_UNVERIFIED: 'A source could not be checked: its page must be public, answer 200 and contain the excerpt word for word.',
  PERSONA_MEMORY_NOT_FOUND: 'Unknown persona memory.',
  PERSONA_MEMORY_LIMIT_REACHED: 'This persona already has {limit} memories. Delete or merge old ones before you add more.',
  PIPELINE_ITEM_NOT_FOUND: 'Unknown pipeline item.',
  PIPELINE_ITEM_CONFLICT: 'The pipeline item is no longer claimed.',
  PIPELINE_NOT_FOUND: 'Unknown pipeline.',
  LIVE_SESSION_NOT_FOUND: 'Unknown live session.',
  LIVE_ALREADY_ACTIVE: 'A live session is already active. End it before creating another.',
  LIVE_PAIRING_INVALID: 'Pairing code is invalid or expired.',
  LIVE_SESSION_ENDED: 'This live session has ended. Create a new live.',
  LIVE_DESTINATION_NOT_READY: 'No destination is ready to stream to. Create a new live.',
  LIVE_ACCOUNT_NOT_FOUND: 'Account not found. Connect the account first.',
  BROWSER_SESSION_REQUIRED: 'This action needs a signed-in browser session.',
};

export function errorMessage(code: ErrorCode): string {
  return DEFAULT_MESSAGES[code];
}

export function formatErrorMessage(
  code: ErrorCode,
  params?: Record<string, string | number>,
): string {
  let message = DEFAULT_MESSAGES[code];
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      message = message.split(`{${key}}`).join(String(value));
    }
  }
  return message;
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (Object.values(ERROR_CODES) as string[]).includes(value);
}
