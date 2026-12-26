export class ThreespeakError extends Error {
  readonly code: 'invalid_credentials' | 'login_failed' | 'upload_failed' | 'register_failed' | 'publish_failed' | 'rc_quota' | 'unknown';
  readonly status?: number;
  readonly detail?: string;

  constructor(
    code: ThreespeakError['code'],
    message: string,
    options?: { cause?: unknown; status?: number; detail?: string },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ThreespeakError';
    this.code = code;
    if (options?.status !== undefined) this.status = options.status;
    if (options?.detail !== undefined) this.detail = options.detail;
  }
}
