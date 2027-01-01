import 'server-only';

import { NextResponse } from 'next/server';
import { accountExists } from '@/lib/access';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { resolveApiKey, validateApiKeyFormat } from '@/lib/api-keys';
import { getOAuthKeys } from '@/lib/oauth/keys';
import { verifyAccessToken } from '@/lib/oauth/tokens';
import { getMcpResource, MCP_TOOL_SCOPE } from '@/lib/oauth/config';
import { isTransientAuthError } from '@/lib/auth-error';
import { noteMcpToolCaller } from '@/lib/mcp-tool-telemetry';
import { onUserActivity } from '@/lib/dispatch/user-activity';
import { rememberResolvedSessionUser } from '@/lib/session-user-cache';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { markWebSessionRejection } from '@/lib/web-session-rejection';

interface SupabaseSessionAuth {
  userId: string;
  accessToken: string;
  isApiKey?: boolean;
  isOAuth?: boolean;
  keyId?: string;
  displayName?: string;
}

export interface SessionCheckOptions {
  confirmSession?: boolean;
}

const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

function mustConfirmSession(request: Request | undefined, options: SessionCheckOptions): boolean {
  if (options.confirmSession !== undefined) return options.confirmSession;
  return request !== undefined && !READ_METHODS.has(request.method);
}

function displayNameFromUserMetadata(userMetadata: unknown): string | undefined {
  if (userMetadata === null || typeof userMetadata !== 'object' || Array.isArray(userMetadata)) {
    return undefined;
  }
  const metadata = userMetadata as Record<string, unknown>;
  for (const key of ['full_name', 'name', 'display_name', 'user_name']) {
    const value = metadata[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

export type SupabaseSessionAuthResult =
  | { auth: SupabaseSessionAuth; error: null }
  | { auth: null; error: NextResponse };

function rememberWebSession(request: Request | undefined, auth: SupabaseSessionAuth): void {
  void onUserActivity(auth.userId);
  if (request !== undefined) {
    rememberResolvedSessionUser(request, {
      userId: auth.userId,
      ...(auth.displayName !== undefined ? { displayName: auth.displayName } : {}),
    });
  }
}

export async function requireSupabaseSession(
  request?: Request,
  options: SessionCheckOptions = {},
): Promise<SupabaseSessionAuthResult> {
  const result = await resolveSupabaseSession(request, options);
  if (result.auth !== null) rememberWebSession(request, result.auth);
  return result;
}

export async function requireWebSession(
  request: Request,
  options: SessionCheckOptions = {},
): Promise<SupabaseSessionAuthResult> {
  if (request.headers.has('authorization') || request.headers.has('x-api-key')) {
    markWebSessionRejection(request);
    return {
      auth: null,
      error: NextResponse.json(
        {
          success: false,
          error: errorMessage(ERROR_CODES.BROWSER_SESSION_REQUIRED),
          code: ERROR_CODES.BROWSER_SESSION_REQUIRED,
        },
        { status: 403 },
      ),
    };
  }
  const result = await resolveCookieSupabaseSession(mustConfirmSession(request, options));
  if (result.auth !== null) rememberWebSession(request, result.auth);
  return result;
}

async function resolveSupabaseSession(
  request: Request | undefined,
  options: SessionCheckOptions,
): Promise<SupabaseSessionAuthResult> {
  if (request) {
    const authHeader = request.headers.get('authorization');
    const xApiKey = request.headers.get('x-api-key');
    let candidateKey: string | null = null;

    if (authHeader?.startsWith('Bearer ')) {
      candidateKey = authHeader.slice(7).trim();
    } else if (xApiKey) {
      candidateKey = xApiKey.trim();
    }

    if (candidateKey && validateApiKeyFormat(candidateKey)) {
      const serviceClient = createSupabaseServiceClient();
      const resolved = await resolveApiKey(candidateKey, serviceClient);
      if (!resolved) {
        return {
          auth: null,
          error: NextResponse.json(
            { success: false, error: 'Invalid API key.' },
            { status: 401 },
          ),
        };
      }
      noteMcpToolCaller(request, resolved.userId, 'api_key');
      return {
        auth: {
          userId: resolved.userId,
          accessToken: candidateKey,
          isApiKey: true,
          keyId: resolved.keyId,
        },
        error: null,
      };
    }

    if (candidateKey && looksLikeJwt(candidateKey)) {
      const oauth = await resolveOAuthAccessToken(candidateKey);
      if (oauth) {
        noteMcpToolCaller(request, oauth.userId, 'oauth');
        return { auth: oauth, error: null };
      }
    }
  }

  return resolveCookieSupabaseSession(mustConfirmSession(request, options));
}

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

async function endedSessionError(supabase: ServerClient, userId: string): Promise<SupabaseSessionAuthResult | null> {
  const { data, error } = await supabase.auth.getUser();
  if (error === null) return data.user.id === userId ? null : unauthorized();
  if (!isTransientAuthError(error)) return unauthorized();
  return {
    auth: null,
    error: NextResponse.json(
      { success: false, error: 'Your session could not be checked. Try again.' },
      { status: 503 },
    ),
  };
}

async function resolveCookieSupabaseSession(confirmSession: boolean): Promise<SupabaseSessionAuthResult> {
  const supabase = await createSupabaseServerClient();
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  const userId: unknown = claims?.sub;
  if (claimsError !== null || claims === undefined || typeof userId !== 'string' || userId.length === 0) {
    return unauthorized();
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();
  const accessToken = session?.access_token;
  if (!accessToken) {
    return unauthorized();
  }
  const ended = confirmSession ? await endedSessionError(supabase, userId) : null;
  if (ended !== null) return ended;

  return {
    auth: {
      userId,
      accessToken,
      displayName: displayNameFromUserMetadata(claims.user_metadata),
    },
    error: null,
  };
}

function looksLikeJwt(value: string): boolean {
  return value.split('.').length === 3;
}

async function resolveOAuthAccessToken(
  candidateKey: string,
): Promise<SupabaseSessionAuth | null> {
  const userId = await oauthTokenOwner(candidateKey);
  if (userId === null || !(await accountExists(userId))) return null;
  return { userId, accessToken: candidateKey, isOAuth: true };
}

async function oauthTokenOwner(candidateKey: string): Promise<string | null> {
  try {
    const keys = await getOAuthKeys();
    const claims = await verifyAccessToken(keys, candidateKey, { resource: getMcpResource() });
    return claims.scope.split(' ').includes(MCP_TOOL_SCOPE) ? claims.sub : null;
  } catch {
    return null;
  }
}

function unauthorized(): SupabaseSessionAuthResult {
  return {
    auth: null,
    error: NextResponse.json(
      { success: false, error: 'Authentication required.' },
      { status: 401 },
    ),
  };
}
