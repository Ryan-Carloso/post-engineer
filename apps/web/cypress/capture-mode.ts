export function shouldCaptureUiScreenshots(env: Record<string, string | undefined>): boolean {
  return env.CYPRESS_CAPTURE_UI_SCREENSHOTS === 'true';
}

export const loadingIndicatorSelector = '[aria-busy="true"], .skeleton-shimmer, .animate-pulse, .animate-spin';

export const determinismCss = [
  '*, *::before, *::after {',
  '  animation: none !important;',
  '  transition: none !important;',
  '  caret-color: transparent !important;',
  '}',
].join('\n');

export const captureSettleTimeoutMs = 3000;
