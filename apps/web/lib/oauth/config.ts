import 'server-only';

const OAUTH_SCOPES = ['mcp:tools', 'offline_access'] as const;

export const MCP_TOOL_SCOPE = 'mcp:tools' as const;

export function getMcpResource(): string {
  const resource = process.env.MCP_RESOURCE?.trim();
  if (!resource) {
    throw new Error('MCP_RESOURCE is not defined');
  }
  return resource.replace(/\/+$/, '');
}

export function resourceMatches(requested: string | null): requested is string {
  if (!requested) return false;
  let normalized = requested.trim();
  while (normalized.endsWith('/')) normalized = normalized.slice(0, -1);
  const resource = getMcpResource();
  return normalized === resource || normalized === `${resource}/mcp`;
}

export function getIssuer(): string {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!appUrl) {
    throw new Error('NEXT_PUBLIC_APP_URL is not defined');
  }
  return appUrl.replace(/\/+$/, '');
}

export function getPrivateKeyPem(): string {
  const pem = process.env.MCP_OAUTH_PRIVATE_KEY_PEM;
  if (!pem) {
    throw new Error('MCP_OAUTH_PRIVATE_KEY_PEM is not defined');
  }
  return pem.replace(/\\n/g, '\n');
}

export function normalizeScope(requested: string | null): string[] | null {
  if (!requested) return ['mcp:tools'];
  const parts = requested.split(/\s+/).filter((part) => part.length > 0);
  const allowed = new Set<string>(OAUTH_SCOPES);
  if (parts.length === 0 || !parts.every((part) => allowed.has(part))) return null;
  return [...new Set(parts)];
}
