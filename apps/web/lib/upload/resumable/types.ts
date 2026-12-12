export type UploadDeadline = AbortSignal | Date;

export type ResumableStep<S, R> = { done: true; result: R } | { done: false; state: S };

export interface ResumableStateBase {
  restarts: number;
  stalls?: number;
}

export type ChunkOutcome<S, R> =
  | { kind: 'progress'; state: S; sentBytes: number }
  | { kind: 'done'; result: R }
  | { kind: 'transient'; status: number | null }
  | { kind: 'expired'; status: number };

export interface UploadFailure {
  message: string;
  status: number | undefined;
  retryable: boolean;
}

export interface ResumableProtocol<S extends ResumableStateBase, R> {
  start(bytes: Uint8Array, signal: AbortSignal): Promise<S>;
  verify(state: S, signal: AbortSignal): Promise<ChunkOutcome<S, R>>;
  send(state: S, bytes: Uint8Array, signal: AbortSignal): Promise<ChunkOutcome<S, R>>;
  nextChunkBytes(state: S): number;
  totalOf(state: S): number;
  fail(failure: UploadFailure): Error;
}

export interface ResumableUpload<S, R> {
  start(bytes: Uint8Array, deadline?: UploadDeadline): Promise<S>;
  continue(state: S, bytes: Uint8Array, deadline?: UploadDeadline): Promise<ResumableStep<S, R>>;
}
