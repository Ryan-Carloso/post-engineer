import { appOrigin } from '@/lib/app-origin';

export function isSameOriginJsonRequest(request: Request): boolean {
  const mediaType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  return request.headers.get('origin') === appOrigin() && mediaType === 'application/json';
}
