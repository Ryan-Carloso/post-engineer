export function shouldCaptureUiScreenshots(env: Record<string, string | undefined>): boolean {
  return env.CYPRESS_CAPTURE_UI_SCREENSHOTS === 'true';
}
