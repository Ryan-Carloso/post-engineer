import { NextResponse } from 'next/server';

export function GET(): NextResponse {
  const token = process.env.OPENAI_APPS_CHALLENGE?.trim();
  if (!token) {
    return new NextResponse('Domain challenge is not configured.', { status: 404 });
  }
  return new NextResponse(token, {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}
