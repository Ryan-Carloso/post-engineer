export class WhopServiceError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'WhopServiceError';
    this.code = code;
    this.status = status;
  }
}

