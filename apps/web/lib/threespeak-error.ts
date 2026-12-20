export class ThreespeakError extends Error {
  readonly code: 'invalid_credentials' | 'login_failed' | 'upload_failed' | 'register_failed' | 'publish_failed' | 'unknown';
  readonly status?: number;

  constructor(code: ThreespeakError['code'], message: string, options?: { cause?: unknown; status?: number }) {
    super(message);
    this.name = 'ThreespeakError';
    this.code = code;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
    if (options?.status !== undefined) this.status = options.status;
  }
}
