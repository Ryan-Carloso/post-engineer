import { NextResponse } from 'next/server';

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await context.params;
  const expected = process.env.MUSE_CHALLENGE_TOKEN?.trim();
  if (!expected || token !== expected) {
    return new NextResponse('Domain challenge is not configured.', { status: 404 });
  }
  return new NextResponse(`muse-challenge=${expected}`, {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}
