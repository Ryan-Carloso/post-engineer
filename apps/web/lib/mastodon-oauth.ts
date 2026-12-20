import 'server-only';

import { MASTODON_SCOPES } from '@/lib/mastodon-text';
import {
  API_TIMEOUT_MS,
  MAX_JSON_BYTES,
  MastodonError,
  formBody,
  isRecord,
  parseJsonBody,
  pinnedRequest,
  rejectHtmlSuccess,
  responseError,
  stringField,
  type MastodonAppCredentials,
  type MastodonDeps,
  type MastodonProfile,
} from '@/lib/mastodon-core';

export async function registerMastodonApp(
  host: string,
  redirectUri: string,
  deps?: MastodonDeps,
): Promise<MastodonAppCredentials> {
  let website = 'https://post-engineer.com';
  try {
    website = new URL(redirectUri).origin;
  } catch {
    website = 'https://post-engineer.com';
  }
  const response = await pinnedRequest(
    host,
    '/api/v1/apps',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody({
        client_name: 'Post Engineer',
        redirect_uris: redirectUri,
        scopes: MASTODON_SCOPES,
        website,
      }),
      timeoutMs: API_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
    },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) {
    const error = responseError('/api/v1/apps', response, bodyText);
    if (
      response.status >= 400 &&
      response.status < 500 &&
      error.code !== 'rate_limited' &&
      error.code !== 'invalid_response'
    ) {
      throw new MastodonError(
        'registration_disabled',
        'This Mastodon instance refused to register the Post Engineer app. App registration may be disabled on this server; ask its administrator or use an instance that allows registration.',
        400,
      );
    }
    throw error;
  }
  rejectHtmlSuccess('/api/v1/apps', response, bodyText);
  const body = parseJsonBody(response, bodyText);
  if (!isRecord(body)) {
    throw new MastodonError('not_mastodon', 'This URL did not behave like a Mastodon instance API.', 400);
  }
  const clientId = stringField(body, 'client_id');
  const clientSecret = stringField(body, 'client_secret');
  if (clientId === null || clientSecret === null) {
    throw new MastodonError('registration_disabled', 'The Mastodon instance did not return app credentials.', 400);
  }
  return { instance: host, clientId, clientSecret };
}

export function buildMastodonAuthorizeUrl(
  host: string,
  clientId: string,
  redirectUri: string,
  state: string,
): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: MASTODON_SCOPES,
    state,
  });
  return `https://${host}/oauth/authorize?${params.toString()}`;
}

export async function exchangeMastodonCode(
  input: {
    host: string;
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
  },
  deps?: MastodonDeps,
): Promise<{ accessToken: string; tokenType: string }> {
  const response = await pinnedRequest(
    input.host,
    '/oauth/token',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody({
        grant_type: 'authorization_code',
        code: input.code,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        redirect_uri: input.redirectUri,
      }),
      timeoutMs: API_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
    },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) {
    const error = responseError('/oauth/token', response, bodyText);
    if (error.code === 'rate_limited' || error.code === 'transient' || error.code === 'invalid_response') throw error;
    throw new MastodonError(
      'oauth_failed',
      'Mastodon did not authorize the connection. Try connecting again from your accounts page.',
      response.status,
      error.detail === undefined ? undefined : { detail: error.detail },
    );
  }
  rejectHtmlSuccess('/oauth/token', response, bodyText);
  const body = parseJsonBody(response, bodyText);
  if (!isRecord(body)) {
    throw new MastodonError('oauth_failed', 'Mastodon returned an invalid authorization response.', 400);
  }
  const accessToken = stringField(body, 'access_token');
  if (accessToken === null) {
    throw new MastodonError('oauth_failed', 'Mastodon returned no access token. Try connecting again.', 400);
  }
  const tokenType = stringField(body, 'token_type');
  return { accessToken, tokenType: tokenType === null ? 'Bearer' : tokenType };
}

function parseProfile(host: string, body: Record<string, unknown>): MastodonProfile {
  const id = stringField(body, 'id');
  const username = stringField(body, 'username');
  const acctRaw = stringField(body, 'acct');
  if (id === null || username === null || acctRaw === null) {
    throw new MastodonError('invalid_response', 'Mastodon returned an incomplete account profile.', 400);
  }
  const acct = acctRaw.includes('@') ? acctRaw : `${acctRaw}@${host}`;
  const displayName = stringField(body, 'display_name');
  return {
    id,
    username,
    acct,
    displayName: displayName === null ? username : displayName,
    avatar: stringField(body, 'avatar'),
  };
}

export async function verifyMastodonCredentials(
  host: string,
  accessToken: string,
  deps?: MastodonDeps,
): Promise<MastodonProfile> {
  const response = await pinnedRequest(
    host,
    '/api/v1/accounts/verify_credentials',
    {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      timeoutMs: API_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
    },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) throw responseError('/api/v1/accounts/verify_credentials', response, bodyText);
  rejectHtmlSuccess('/api/v1/accounts/verify_credentials', response, bodyText);
  const body = parseJsonBody(response, bodyText);
  if (!isRecord(body)) {
    throw new MastodonError('invalid_response', 'Mastodon returned an invalid account profile.', 400);
  }
  return parseProfile(host, body);
}
