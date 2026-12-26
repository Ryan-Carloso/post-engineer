export function personaKitHref(personaId: string): string {
  return `/personas/${encodeURIComponent(personaId)}`;
}

const PERSONA_ROUTE = /^\/personas\/([^/]+)(?:\/edit)?$/;

export function personaIdFromPath(pathname: string): string | null {
  const match = PERSONA_ROUTE.exec(pathname);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}
