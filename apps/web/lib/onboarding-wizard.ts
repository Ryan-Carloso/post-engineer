'use client';

import { create } from 'zustand';

import { logClientError } from '@/lib/client-logger';
import { errorMessageOf, scrubErrorText } from '@/lib/scrub-error-text';
import { ONBOARDING_WIZARD_SEEN_KEY, ONBOARDING_WIZARD_SEEN_METADATA_KEY } from '@/lib/onboarding-wizard-keys';

export const ONBOARDING_WIZARD_STEPS = 5;

function scrubbedReason(error: unknown): string {
  const message = scrubErrorText(errorMessageOf(error));
  return message === '' ? 'unknown error' : message;
}

export interface OnboardingAuthClient {
  auth: {
    getUser: () => Promise<{
      data: { user: { user_metadata?: Record<string, unknown> } | null };
      error: unknown;
    }>;
    updateUser: (attributes: { data: Record<string, unknown> }) => Promise<{ error: unknown }>;
  };
}

export function readOnboardingWizardSeen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(ONBOARDING_WIZARD_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markOnboardingWizardSeenLocally(): void {
  try {
    window.localStorage.setItem(ONBOARDING_WIZARD_SEEN_KEY, '1');
  } catch (error) {
    logClientError('[onboarding] seen-flag local write failed', scrubbedReason(error));
  }
}

export async function shouldAutoOpenOnboardingWizard(client: OnboardingAuthClient): Promise<boolean> {
  if (readOnboardingWizardSeen()) return false;
  const { data, error } = await client.auth.getUser();
  if (error !== null && error !== undefined) {
    logClientError('[onboarding] account read failed; wizard stays closed', scrubbedReason(error));
    return false;
  }
  if (data.user === null) return false;
  if (data.user.user_metadata?.[ONBOARDING_WIZARD_SEEN_METADATA_KEY] === true) {
    markOnboardingWizardSeenLocally();
    return false;
  }
  return true;
}

export async function markOnboardingWizardSeen(client: OnboardingAuthClient): Promise<void> {
  markOnboardingWizardSeenLocally();
  const { error } = await client.auth.updateUser({ data: { [ONBOARDING_WIZARD_SEEN_METADATA_KEY]: true } });
  if (error !== null && error !== undefined) {
    logClientError('[onboarding] account seen-flag write failed', scrubbedReason(error));
  }
}

function clampOnboardingStep(step: number): number {
  if (!Number.isFinite(step)) return 1;
  return Math.min(Math.max(Math.trunc(step), 1), ONBOARDING_WIZARD_STEPS);
}

interface OnboardingWizardState {
  isOpen: boolean;
  step: number;
  open: () => void;
  close: () => void;
  next: () => void;
  back: () => void;
  goTo: (step: number) => void;
}

export const useOnboardingWizardStore = create<OnboardingWizardState>((set, get) => ({
  isOpen: false,
  step: 1,
  open: () => set({ isOpen: true, step: 1 }),
  close: () => set({ isOpen: false, step: 1 }),
  next: () => set({ step: clampOnboardingStep(get().step + 1) }),
  back: () => set({ step: clampOnboardingStep(get().step - 1) }),
  goTo: (step) => set({ step: clampOnboardingStep(step) }),
}));
