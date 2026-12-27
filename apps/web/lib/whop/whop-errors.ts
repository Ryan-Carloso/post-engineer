export class WhopServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly cause?: unknown;

  constructor(code: string, message: string, status: number, cause?: unknown) {
    super(message);
    this.name = 'WhopServiceError';
    this.code = code;
    this.status = status;
    if (cause !== undefined) this.cause = cause;
  }
}
