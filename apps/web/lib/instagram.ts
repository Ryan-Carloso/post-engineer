import 'server-only';

import axios, { AxiosError } from 'axios';
import crypto from 'crypto';
import { withCallSignal } from '@/lib/call-signal';
import { logger } from '@/lib/logger';
import { InstagramApiError } from '@/lib/errors';
import {
  createInstagramContainer,
  publishInstagramContainer,
  throwInstagramApiError,
  type InstagramPublishResult,
} from '@/lib/instagram-container';
import { parseInstagramInsightsPayload } from '@/lib/instagram-insights';
import { INSTAGRAM_USERNAME_FALLBACK } from '@/lib/providers/registry';

export interface InstagramLongLivedToken {
  accessToken: string;
  tokenType: string;
  expiresIn: number;
}

const INSTAGRAM_PROFILE_TIMEOUT_MS = 8000;
const INSTAGRAM_REQUEST_TIMEOUT_MS = 15_000;
const CONTAINER_POLL_BASE_DELAY_MS = 2_000;
const CONTAINER_POLL_MAX_DELAY_MS = 15_000;
const CONTAINER_POLL_DEADLINE_MS = 120_000;

const INSTAGRAM_PROFILE_FIELDS =
  'id,username,name,profile_picture_url,followers_count,media_count';

export interface InstagramProfile {
  userdId: string;
  username: string;
  name?: string;
  profilePictureUrl?: string;
  followersCount?: number;
  mediaCount?: number;
}

function signalOf(callSignal: AbortSignal | undefined, timeoutMs: number): { signal?: AbortSignal } {
  return callSignal === undefined ? {} : { signal: withCallSignal(callSignal, timeoutMs) };
}

function throwIfCallExpired(callSignal: AbortSignal | undefined): void {
  if (callSignal?.aborted === true) {
    throw new InstagramApiError('Instagram publishing stopped at the invocation deadline', 504);
  }
}

function isRetryablePollError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const axiosError = error as AxiosError;
  return axiosError.code === 'ECONNABORTED' || axiosError.response === undefined;
}

export class InstagramService {
  private static apiVersion = 'v23.0';

  static getApiVersion(): string {
    return InstagramService.apiVersion;
  }

  private apiVersion: string;
  private clientId: string;
  private clientSecret: string;
  private redirectUri: string;

  constructor(redirectUriOverride?: string) {
    this.apiVersion = InstagramService.apiVersion;

    if (!process.env.INSTAGRAM_CLIENT_ID) {
      throw new Error('INSTAGRAM_CLIENT_ID environment variable is required');
    }
    if (!process.env.INSTAGRAM_CLIENT_SECRET) {
      throw new Error('INSTAGRAM_CLIENT_SECRET environment variable is required');
    }
    const redirectUri = redirectUriOverride ?? process.env.INSTAGRAM_REDIRECT_URI;
    if (!redirectUri) {
      throw new Error('INSTAGRAM_REDIRECT_URI environment variable is required');
    }

    this.clientId = process.env.INSTAGRAM_CLIENT_ID;
    this.clientSecret = process.env.INSTAGRAM_CLIENT_SECRET;
    this.redirectUri = redirectUri;

  }

  getAuthorizationUrl(state: string): string {
    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments,instagram_business_content_publish,instagram_business_manage_insights',
      state,
    });

    return `https://www.instagram.com/oauth/authorize?${params.toString()}`;
  }

  private handleApiError(error: unknown, context: string, options: { log: boolean } = { log: true }): never {
    throwInstagramApiError(error, context, options);
  }

  private requestConfig(
    params: Record<string, unknown>,
    timeoutMs: number,
    callSignal: AbortSignal | undefined,
  ): Record<string, unknown> {
    return { params, timeout: timeoutMs, ...signalOf(callSignal, timeoutMs) };
  }

  private redactSecrets(text: string): string {
    if (!text || !this.clientSecret) return text;
    return text.split(this.clientSecret).join('[redacted]');
  }

  private describeTokenExchangeError(status: number, rawBody: string): string {
    let detail = this.redactSecrets(rawBody).slice(0, 500);
    try {
      const parsed = JSON.parse(rawBody) as Record<string, unknown>;
      const candidates = [
        parsed.error_message,
        parsed.message,
        parsed.error_description,
      ];
      const found = candidates.find(
        (v): v is string => typeof v === 'string' && v.length > 0
      );
      if (found) {
        detail = this.redactSecrets(found);
      } else if (typeof parsed.error === 'string' && parsed.error.length > 0) {
        detail = this.redactSecrets(parsed.error);
      } else if (typeof parsed.error === 'object' && parsed.error !== null) {
        const nested = (parsed.error as Record<string, unknown>).message;
        detail =
          typeof nested === 'string' && nested.length > 0
            ? this.redactSecrets(nested)
            : detail;
      }
    } catch {
    }
    return `Instagram token exchange failed (status ${status}): ${detail || 'no details'}`;
  }

  private async exchangeCodeForShortLivedToken(
    code: string,
    callSignal?: AbortSignal,
  ): Promise<{ accessToken: string; userId: string }> {
    const tokenEndpoint = 'https://api.instagram.com/oauth/access_token';

    let response: Response;
    try {
      response = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          grant_type: 'authorization_code',
          redirect_uri: this.redirectUri,
          code,
        }),
        signal: withCallSignal(callSignal, INSTAGRAM_REQUEST_TIMEOUT_MS),
      });
    } catch (networkError) {
      const rawMessage =
        networkError instanceof Error ? networkError.message : String(networkError);
      logger.error(
        '[instagram] token exchange network error',
        networkError instanceof Error ? networkError : new Error(rawMessage),
        { message: this.redactSecrets(rawMessage) }
      );
      throw new InstagramApiError(
        `Instagram token exchange request failed: ${this.redactSecrets(rawMessage)}`,
        500,
        networkError instanceof Error ? networkError : undefined
      );
    }

    if (!response.ok) {
      const rawBody = await response.text().catch(() => '');
      const message = this.describeTokenExchangeError(response.status, rawBody);
      logger.error('[instagram] token exchange failed', new Error(message), {
        status: response.status,
        body: this.redactSecrets(rawBody).slice(0, 500),
      });
      throw new InstagramApiError(message, response.status);
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new InstagramApiError(
        `Instagram token exchange returned an invalid response (status ${response.status}).`,
        response.status
      );
    }
    const parsed = data as { access_token?: unknown; user_id?: unknown };
    if (typeof parsed.access_token !== 'string' || !parsed.access_token) {
      throw new InstagramApiError(
        `Instagram token exchange did not return an access_token (status ${response.status}).`,
        response.status
      );
    }
    return {
      accessToken: parsed.access_token,
      userId: String(parsed.user_id ?? ''),
    };
  }

  async exchangeCodeForLongLivedToken(
    code: string,
    callSignal?: AbortSignal,
  ): Promise<InstagramLongLivedToken> {
    const longLivedEndpoint = 'https://graph.instagram.com/access_token';

    const shortLived = await this.exchangeCodeForShortLivedToken(code, callSignal);

    try {
      const longTokenResponse = await axios.get(
        longLivedEndpoint,
        this.requestConfig(
          {
            grant_type: 'ig_exchange_token',
            client_secret: this.clientSecret,
            access_token: shortLived.accessToken,
          },
          INSTAGRAM_REQUEST_TIMEOUT_MS,
          callSignal,
        ),
      );

      const longLived = longTokenResponse.data as {
        access_token: string;
        token_type: string;
        expires_in: number;
      };

      return {
        accessToken: longLived.access_token,
        tokenType: longLived.token_type || 'bearer',
        expiresIn: longLived.expires_in,
      };
    } catch (error) {
      this.handleApiError(error, 'exchangeCodeForLongLivedToken', { log: false });
    }
  }
  async getMediaInsights(
    mediaId: string,
    accessToken: string,
    callSignal?: AbortSignal,
  ): Promise<Record<string, number>> {
    try {
      const response = await axios.get(
        `https://graph.instagram.com/${this.apiVersion}/${encodeURIComponent(mediaId)}/insights`,
        this.requestConfig({ metric: 'views,likes,comments,saved', access_token: accessToken }, 15_000, callSignal),
      );
      return parseInstagramInsightsPayload(response.data);
    } catch (error) {
      this.handleApiError(error, 'getMediaInsights', { log: false });
    }
  }

  async getProfile(accessToken: string, callSignal?: AbortSignal): Promise<InstagramProfile> {
    try {
      const response = await axios.get(
        `https://graph.instagram.com/${this.apiVersion}/me`,
        this.requestConfig(
          {
            fields: INSTAGRAM_PROFILE_FIELDS,
            access_token: accessToken,
          },
          INSTAGRAM_PROFILE_TIMEOUT_MS,
          callSignal,
        ),
      );

      const data = response.data as {
        id: string;
        username?: string;
        name?: string;
        profile_picture_url?: string;
        followers_count?: number;
        media_count?: number;
      };

      const profile = {
        userdId: data.id,
        username: data.username || INSTAGRAM_USERNAME_FALLBACK,
        name: data.name,
        profilePictureUrl: data.profile_picture_url,
        followersCount: data.followers_count,
        mediaCount: data.media_count,
      };

      return profile;
    } catch (error) {
      this.handleApiError(error, 'getProfile');
    }
  }

  async publishMedia(
    igUserId: string,
    accessToken: string,
    caption: string,
    mediaUrl: string,
    isVideo: boolean,
    aiLabel = false,
    callSignal?: AbortSignal,
  ): Promise<InstagramPublishResult> {
    const mediaType = isVideo ? 'REELS' : 'IMAGE';

    try {
      const creationId = await createInstagramContainer({
        apiVersion: this.apiVersion,
        igUserId,
        accessToken,
        caption,
        mediaUrl,
        isVideo,
        aiLabel,
        signal: callSignal,
      });

      await this.waitForContainer(creationId, accessToken, callSignal);

      const published = await publishInstagramContainer(this.apiVersion, igUserId, accessToken, creationId, callSignal);
      return published;
    } catch (error) {
      const axiosData = error && typeof error === 'object' && 'response' in error
        ? (error as { response?: { status?: number; data?: unknown } })
        : undefined;
      logger.error('[instagram] publishMedia failed', error, {
        igUserId,
        mediaType,
        mediaUrlHash: crypto.createHash('sha256').update(mediaUrl).digest('hex').slice(0, 12),
        status: axiosData?.response?.status,
        apiError: axiosData?.response?.data,
        message: error instanceof Error ? error.message : String(error),
      });
      this.handleApiError(error, 'publishMedia', { log: false });
    }
  }

  async publishCarouselMedia(
    igUserId: string,
    accessToken: string,
    caption: string,
    mediaUrls: string[],
    aiLabel = false,
    callSignal?: AbortSignal,
  ): Promise<InstagramPublishResult> {
    try {
      const [coverUrl] = mediaUrls;
      if (coverUrl === undefined) {
        throw new Error('Instagram carousel requires at least one image');
      }
      const children: string[] = [];
      for (const mediaUrl of mediaUrls) {
        const childId = await createInstagramContainer({
          apiVersion: this.apiVersion,
          igUserId,
          accessToken,
          caption: '',
          mediaUrl,
          isVideo: false,
          aiLabel: false,
          isCarouselItem: true,
          signal: callSignal,
        });
        await this.waitForContainer(childId, accessToken, callSignal);
        children.push(childId);
      }
      const creationId = await createInstagramContainer({
        apiVersion: this.apiVersion,
        igUserId,
        accessToken,
        caption,
        mediaUrl: coverUrl,
        isVideo: false,
        aiLabel,
        children,
        signal: callSignal,
      });
      await this.waitForContainer(creationId, accessToken, callSignal);
      return await publishInstagramContainer(this.apiVersion, igUserId, accessToken, creationId, callSignal);
    } catch (error) {
      logger.error('[instagram] publishCarouselMedia failed', error, {
        igUserId,
        mediaType: 'CAROUSEL',
        message: error instanceof Error ? error.message : String(error),
      });
      this.handleApiError(error, 'publishCarouselMedia', { log: false });
    }
  }

  private pollFailure(error: unknown, creationId: string, attempt: number): void {
    if (error instanceof InstagramApiError) throw error;
    logger.warn('[instagram] waitForContainer polling failed', {
      creationId,
      attempt,
      error: error instanceof Error ? error.message : String(error),
    });
    if (!isRetryablePollError(error)) this.handleApiError(error, 'waitForContainer', { log: false });
  }

  private async waitForContainer(
    creationId: string,
    accessToken: string,
    callSignal?: AbortSignal,
  ): Promise<void> {
    const maxAttempts = 30;
    const startedAt = Date.now();
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const remainingMs = CONTAINER_POLL_DEADLINE_MS - (Date.now() - startedAt);
      if (remainingMs <= 0) break;
      throwIfCallExpired(callSignal);
      try {
        const response = await axios.get(
          `https://graph.instagram.com/${this.apiVersion}/${creationId}`,
          this.requestConfig(
            { fields: 'status_code', access_token: accessToken },
            Math.min(INSTAGRAM_REQUEST_TIMEOUT_MS, remainingMs),
            callSignal,
          ),
        );
        const status = (response.data as { status_code?: string }).status_code;
        if (status === 'FINISHED' || status === 'PUBLISHED') return;
        if (status === 'ERROR' || status === 'EXPIRED') {
          throw new InstagramApiError(
            `Instagram media processing failed (creation ${creationId}, status ${status}, attempt ${attempt})`,
            400,
            undefined,
            undefined,
            undefined,
            { remoteTerminal: true },
          );
        }
      } catch (error) {
        this.pollFailure(error, creationId, attempt);
      }
      const budgetLeftMs = CONTAINER_POLL_DEADLINE_MS - (Date.now() - startedAt);
      if (budgetLeftMs <= 0) break;
      const delayMs = Math.min(
        CONTAINER_POLL_BASE_DELAY_MS * 2 ** attempt,
        CONTAINER_POLL_MAX_DELAY_MS,
        budgetLeftMs,
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    throw new InstagramApiError('Timed out waiting for media processing', 408);
  }

  async refreshLongLivedToken(accessToken: string, callSignal?: AbortSignal): Promise<InstagramLongLivedToken> {
    try {
      const response = await axios.get(
        'https://graph.instagram.com/refresh_access_token',
        this.requestConfig({ grant_type: 'ig_refresh_token', access_token: accessToken }, 15_000, callSignal),
      );

      const data = response.data as { access_token?: unknown; token_type?: unknown; expires_in?: unknown };
      if (typeof data.access_token !== 'string' || data.access_token === '') {
        throw new InstagramApiError('Instagram token refresh returned no access token', 502);
      }
      if (typeof data.expires_in !== 'number' || !(data.expires_in > 0)) {
        throw new InstagramApiError('Instagram token refresh returned an invalid expires_in', 502);
      }
      const tokenType = typeof data.token_type === 'string' && data.token_type !== '' ? data.token_type : 'bearer';
      return { accessToken: data.access_token, tokenType, expiresIn: data.expires_in };
    } catch (error) {
      if (error instanceof InstagramApiError) throw error;
      this.handleApiError(error, 'refreshLongLivedToken');
    }
  }
}
