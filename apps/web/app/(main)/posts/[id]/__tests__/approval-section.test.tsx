import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ScheduledSlot } from '@/lib/api';
import { HttpStatusError } from '@/lib/errors';
import { I18nProvider } from '@/lib/i18n/provider';
import { STORAGE_KEY } from '@/lib/i18n/types';
import { ApprovalSection } from '../approval-section';

const approveState = vi.hoisted(() => ({
  isPending: false,
  isError: false,
  error: null as unknown,
  mutate: vi.fn(),
}));

vi.mock('@/lib/api-approval', () => ({
  useApproveSlotMutation: () => approveState,
}));

const RAW = 'RAW_SERVER_MESSAGE_SHOULD_NOT_RENDER';
const FRESH_AT = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

const SLOT: ScheduledSlot = {
  id: 'slot-1',
  scheduleId: 's1',
  slotAt: FRESH_AT,
  status: 'awaiting_approval',
  title: 'Held video',
};

const MEDIA_GONE = {
  en: "This post's media is no longer available. Delete it and upload the media again.",
  pt: 'A mídia desta publicação não está mais disponível. Apaga-a e envia a mídia de novo.',
} as const;

const EXPIRED = {
  en: 'Scheduled time passed — pick a new time, then approve.',
  pt: 'A hora marcada passou — escolhe uma nova hora e aprova depois.',
} as const;

const GENERIC = {
  en: 'Could not approve this post. Please try again.',
  pt: 'Não foi possível aprovar esta publicação. Tenta novamente.',
} as const;

const MEDIA_GONE_CODES = ['VIDEO_UPLOAD_CONSUMED', 'VIDEO_UPLOAD_NOT_FOUND', 'VIDEO_UPLOAD_FILE_MISSING'] as const;

function renderSection(locale: 'en' | 'pt') {
  window.localStorage.setItem(STORAGE_KEY, locale);
  cleanup();
  return render(
    <I18nProvider>
      <ApprovalSection slot={SLOT} publishMode="scheduled" />
    </I18nProvider>,
  );
}

function showError(error: unknown) {
  approveState.isPending = false;
  approveState.isError = true;
  approveState.error = error;
}

describe('ApprovalSection approve errors', () => {
  beforeEach(() => {
    approveState.isPending = false;
    approveState.isError = false;
    approveState.error = null;
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it.each(MEDIA_GONE_CODES)('renders the delete hint for %s in EN and PT', (code) => {
    showError(new HttpStatusError(RAW, 409, code));

    for (const locale of ['en', 'pt'] as const) {
      renderSection(locale);
      const alert = screen.getByTestId('detail-approval-error');
      expect(alert).toHaveTextContent(MEDIA_GONE[locale]);
      expect(alert.textContent).not.toContain(RAW);
    }
  });

  it('renders the expired copy for SLOT_EXPIRED in EN and PT', () => {
    showError(new HttpStatusError(RAW, 409, 'SLOT_EXPIRED'));

    for (const locale of ['en', 'pt'] as const) {
      renderSection(locale);
      const alert = screen.getByTestId('detail-approval-error');
      expect(alert).toHaveTextContent(EXPIRED[locale]);
      expect(alert.textContent).not.toContain(RAW);
    }
  });

  it.each([
    ['an unknown code', new HttpStatusError(RAW, 500, 'INTERNAL_ERROR')],
    ['no code', new HttpStatusError(RAW, 500)],
    ['a TypeError', new TypeError('Failed to fetch')],
  ])('renders the generic approve error for %s in EN and PT', (_name, error) => {
    showError(error);

    for (const locale of ['en', 'pt'] as const) {
      renderSection(locale);
      const alert = screen.getByTestId('detail-approval-error');
      expect(alert).toHaveTextContent(GENERIC[locale]);
      expect(alert.textContent).not.toContain(RAW);
      expect(alert.textContent).not.toContain('Failed to fetch');
    }
  });
});
