import { NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { validateDcrMetadata } from '@/lib/oauth/clients';
import { DCR_MAX_BODY_BYTES, readBoundedText } from '@/lib/oauth/dcr-limits';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';

export async function POST(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.oauthRegister);
  if (limited) return limited;

  const raw = await readBoundedText(request, DCR_MAX_BODY_BYTES);
  if (!raw.ok) {
    return NextResponse.json(
      { error: `Request body must be at most ${DCR_MAX_BODY_BYTES} bytes.` },
      { status: 413 },
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(raw.text) as unknown;
  } catch {
    return NextResponse.json({ error: 'Request body must be JSON.' }, { status: 400 });
  }

  const validation = validateDcrMetadata(body);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const overTotal = await applyRateLimit(request, RATE_LIMITS.oauthRegisterTotal, 'all');
  if (overTotal) return overTotal;

  const clientId = `mcp_client_${randomBytes(16).toString('hex')}`;
  const supabase = createSupabaseServiceClient();
  const { error } = await supabase.rpc('register_mcp_client', {
    p_client_id: clientId,
    p_client_name: validation.clientName,
    p_redirect_uris: validation.redirectUris,
  });

  if (error) {
    logger.error('[oauth/register] client registration failed', error);
    return NextResponse.json({ error: 'Failed to register client.' }, { status: 500 });
  }

  return NextResponse.json(
    {
      client_id: clientId,
      client_name: validation.clientName,
      redirect_uris: validation.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    { status: 201 },
  );
}
