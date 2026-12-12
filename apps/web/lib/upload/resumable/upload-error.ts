import type { UploadFailure } from './types';

export class ResumableUploadError extends Error {
  readonly status: number | undefined;
  readonly retryable: boolean;

  constructor(failure: UploadFailure) {
    super(failure.message);
    this.name = 'ResumableUploadError';
    this.status = failure.status;
    this.retryable = failure.retryable;
  }
}
