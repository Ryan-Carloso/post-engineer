const webSessionRejections = new WeakSet<Request>();

export function markWebSessionRejection(request: Request): void {
  webSessionRejections.add(request);
}

export function isWebSessionRejection(request: Request): boolean {
  return webSessionRejections.has(request);
}
