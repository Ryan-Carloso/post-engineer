export function withCallSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
}

export function callSignalFetch(signal: AbortSignal | undefined): typeof fetch {
  if (signal === undefined) return fetch;
  return (input, init) => {
    const own = init?.signal;
    const combined = own === undefined || own === null ? signal : AbortSignal.any([signal, own]);
    return fetch(input, { ...init, signal: combined });
  };
}
