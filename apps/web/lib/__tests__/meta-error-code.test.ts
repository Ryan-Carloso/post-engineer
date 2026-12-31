import { describe, it, expect } from 'vitest';

import { FacebookError } from '@/lib/errors';
import { isUnsupportedFacebookAiLabelError, readMetaErrorCode, readMetaErrorSubcode } from '@/lib/meta-error-code';

describe('readMetaErrorCode / readMetaErrorSubcode', () => {
  const metaBody = {
    error: {
      message:
        'Unsupported get request. Object with ID \'123\' does not exist, cannot be loaded due to missing permissions, or does not support this operation.',
      type: 'RestException',
      code: 100,
      error_subcode: 33,
      fbtrace_id: 'trace-1',
    },
  };

  it('reads code and error_subcode from the Meta envelope', () => {
    expect(readMetaErrorCode(metaBody)).toBe(100);
    expect(readMetaErrorSubcode(metaBody)).toBe(33);
  });

  it('reads a dead-token envelope (code 190, no subcode)', () => {
    const body = {
      error: {
        message: 'Error validating access token',
        type: 'OAuthException',
        code: 190,
        fbtrace_id: 'trace-2',
      },
    };
    expect(readMetaErrorCode(body)).toBe(190);
    expect(readMetaErrorSubcode(body)).toBeUndefined();
  });

  it('classifies the AI label capability and unsupported-post rejections as unsupported', () => {
    expect(
      isUnsupportedFacebookAiLabelError(
        new FacebookError('FACEBOOK_AI_LABEL_FAILED: (#3) Application does not have the capability to make this API call.', 400, 3),
      ),
    ).toBe(true);
    expect(
      isUnsupportedFacebookAiLabelError(
        new FacebookError(
          "FACEBOOK_AI_LABEL_FAILED: Unsupported post request. Object with ID '2091072488278195' does not exist, cannot be loaded due to missing permissions, or does not support this operation.",
          400,
          100,
          33,
        ),
      ),
    ).toBe(true);
    expect(
      isUnsupportedFacebookAiLabelError(
        new FacebookError('FACEBOOK_AI_LABEL_FAILED: Meta returned no Page post id for this media', 502, undefined, undefined, { aiLabelUnsupported: true }),
      ),
    ).toBe(true);
    expect(
      isUnsupportedFacebookAiLabelError(
        new FacebookError('FACEBOOK_AI_LABEL_FAILED: (#12) singular statuses API is deprecated for versions v2.4 and higher', 400, 12),
      ),
    ).toBe(true);
  });

  it('classifies only the deterministic nonexisting-field post_id lookup answer as unsupported', () => {
    expect(
      isUnsupportedFacebookAiLabelError(
        new FacebookError('FACEBOOK_AI_LABEL_LOOKUP_FAILED: (#100) Tried accessing nonexisting field (post_id)', 400, 100),
      ),
    ).toBe(true);
    expect(
      isUnsupportedFacebookAiLabelError(
        new FacebookError('FACEBOOK_AI_LABEL_LOOKUP_FAILED: (#100) Tried accessing nonexisting field (video_insights)', 400, 100),
      ),
    ).toBe(false);
    expect(
      isUnsupportedFacebookAiLabelError(
        new FacebookError('FACEBOOK_AI_LABEL_LOOKUP_FAILED: (#3) Application does not have the capability to make this API call.', 400, 3),
      ),
    ).toBe(false);
    expect(
      isUnsupportedFacebookAiLabelError(
        new FacebookError('FACEBOOK_AI_LABEL_LOOKUP_FAILED: status 500', 500),
      ),
    ).toBe(false);
  });

  it('does not classify other Facebook failures as unsupported AI label failures', () => {
    expect(isUnsupportedFacebookAiLabelError(new FacebookError('FACEBOOK_AI_LABEL_FAILED: status 500', 500))).toBe(false);
    expect(isUnsupportedFacebookAiLabelError(new FacebookError('FACEBOOK_PUBLISH_FAILED: (#3) capability', 400, 3))).toBe(false);
    expect(isUnsupportedFacebookAiLabelError(new FacebookError('FACEBOOK_AI_LABEL_FAILED: invalid parameter', 400, 100, 123))).toBe(false);
    expect(isUnsupportedFacebookAiLabelError(new FacebookError('FACEBOOK_AI_LABEL_FAILED: invalid parameter', 400, 12))).toBe(false);
    expect(isUnsupportedFacebookAiLabelError(new Error('FACEBOOK_AI_LABEL_FAILED: (#3) capability'))).toBe(false);
    expect(isUnsupportedFacebookAiLabelError(null)).toBe(false);
  });

  it('returns undefined for non-envelope bodies and non-numeric fields', () => {
    expect(readMetaErrorCode(null)).toBeUndefined();
    expect(readMetaErrorSubcode(null)).toBeUndefined();
    expect(readMetaErrorCode({ error: 'string' })).toBeUndefined();
    expect(readMetaErrorSubcode({ error: 'string' })).toBeUndefined();
    expect(readMetaErrorCode({ error: { code: '100' } })).toBeUndefined();
    expect(readMetaErrorSubcode({ error: { error_subcode: '33' } })).toBeUndefined();
    expect(readMetaErrorCode({})).toBeUndefined();
    expect(readMetaErrorSubcode({})).toBeUndefined();
  });
});
