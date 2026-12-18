export interface ResolvedSessionUser {
  userId: string;
  displayName?: string;
}

const usersByRequest = new WeakMap<object, ResolvedSessionUser>();

export function rememberResolvedSessionUser(request: object, user: ResolvedSessionUser): void {
  usersByRequest.set(request, user);
}

export function peekResolvedSessionUser(request: object): ResolvedSessionUser | undefined {
  return usersByRequest.get(request);
}
