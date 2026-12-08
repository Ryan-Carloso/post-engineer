import posthog from 'posthog-js';
import { getTelemetryEnvironment, shouldSendTelemetry } from './posthog-config';
import { scrubSecrets } from './scrub';
import { scrubTextLeaves } from './scrub-error-text';

const STRING_CAP = 500;

export function trackClientEvent(eventName: string, properties?: Record<string, unknown>): void {
  if (!shouldSendTelemetry()) return;
  try {
    const props = scrubSecrets({ ...(properties ?? {}) });
    for (const [key, value] of Object.entries(props)) {
      props[key] = scrubTextLeaves(value, STRING_CAP);
    }
    posthog.capture(eventName, {
      ...props,
      source: 'web-client',
      environment: getTelemetryEnvironment(),
      $lib: 'posthog-js',
    });
  } catch {
  }
}
