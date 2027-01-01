export const SLOT_READY = 'ready';
export const SLOT_PUBLISHING = 'publishing';
export const SLOT_PUBLISHED = 'published';
export const SLOT_FAILED = 'failed';

export const MAX_PUBLISH_ATTEMPTS = 3;
export const PUBLISH_RETRY_DELAY_SECONDS = [30, 120, 600] as const;
export const UPLOAD_LIMIT_RETRY_DELAY_SECONDS = [6 * 60 * 60, 19 * 60 * 60] as const;
export const RC_QUOTA_RETRY_DELAY_SECONDS = 24 * 60 * 60;
export const RC_QUOTA_MAX_WAIT_SECONDS = 7 * 24 * 60 * 60;
export const MAX_RETRY_AFTER_SECONDS = 25 * 60 * 60;
export const PUBLISH_IN_PROGRESS_DELAYS_SECONDS = [60, 120, 240, 480, 960] as const;
export const ATTEMPT_LEASE_SECONDS = 30 * 60;
export const BINDING_RETRY_DELAY_SECONDS = 60;
export const WAKEUP_ATTEMPT_LEASE_SECONDS = 6 * 60;
export const WAKEUP_WORK_BUDGET_MS = 240 * 1000;
export const WAKEUP_CALL_DEADLINE_MS = 270 * 1000;
export const MAX_DISPATCH_HOPS = 12;

export const PUBLISH_DUE_MAX_SLOTS_PER_TICK = 20;
export const PUBLISH_DUE_TICK_BUDGET_MS = 10 * 60 * 1000;
export const PUBLISH_CALL_TIMEOUT_MS = 25 * 60 * 1000;
export const OUTAGE_REMINDER_MS = 30 * 60 * 1000;
export const EXPIRE_BATCH_LIMIT = 100;

export const UPLOADS_BUCKET = 'uploads';
export const VIDEOS_BUCKET = 'videos';
