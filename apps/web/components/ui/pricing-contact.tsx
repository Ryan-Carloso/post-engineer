'use client';

import type { ReactNode } from 'react';
import { Code2, Mail, MessagesSquare } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/lib/i18n/provider';
import { WHATSAPP_GROUP_URL, GITHUB_URL, whatsappUrl } from '@/lib/public-links';

export const SUPPORT_EMAIL = 'madebyryandev@gmail.com';

export function PricingContactCard(): ReactNode {
  const { t } = useI18n();
  return (
    <Card
      data-testid="pricing-contact"
      padding="none"
      className="mt-8 grid overflow-hidden rounded-3xl border-hairline lg:grid-cols-5"
    >
      <article className="flex flex-col gap-5 p-6 sm:p-8 lg:col-span-3">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand"
          >
            <MessagesSquare className="size-5" />
          </span>
          <div>
            <h3 className="text-lg font-bold tracking-tight text-ink">
              {t('landing.pricingContactTitle')}
            </h3>
            <p className="mt-1.5 max-w-lg text-sm leading-relaxed text-muted-text">
              {t('landing.pricingContactText')}
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <a
            href={whatsappUrl(t('landing.pricingWhatsappBeta'))}
            target="_blank"
            rel="noreferrer"
            data-testid="pricing-whatsapp-cta"
            className="inline-flex items-center justify-center rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-hover"
          >
            {t('landing.pricingWhatsappCta')} ↗
          </a>
          <a
            href={WHATSAPP_GROUP_URL}
            target="_blank"
            rel="noreferrer"
            data-testid="pricing-whatsapp-group-cta"
            className="inline-flex items-center justify-center rounded-xl bg-card px-4 py-2.5 text-sm font-semibold text-ink ring-1 ring-line transition-colors hover:bg-sunken"
          >
            {t('landing.pricingWhatsappGroupCta')} ↗
          </a>
        </div>
        <a
          href={`mailto:${SUPPORT_EMAIL}`}
          data-testid="pricing-email-cta"
          className="inline-flex w-fit items-center gap-2 text-sm font-medium text-muted-text transition-colors hover:text-ink"
        >
          <Mail aria-hidden="true" className="size-4 shrink-0" />
          {t('landing.pricingEmailCta')}: {SUPPORT_EMAIL}
        </a>
      </article>
      <article className="flex flex-col justify-center gap-5 border-t border-hairline bg-surface p-6 sm:p-8 lg:col-span-2 lg:border-t-0 lg:border-l">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sunken text-ink-soft"
          >
            <Code2 className="size-5" />
          </span>
          <div>
            <h3 className="text-lg font-bold tracking-tight text-ink">
              {t('landing.pricingGithubTitle')}
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-text">
              {t('landing.pricingGithubText')}
            </p>
          </div>
        </div>
        <a
          href={GITHUB_URL}
          target="_blank"
          rel="noreferrer"
          data-testid="pricing-github-cta"
          className="inline-flex w-fit items-center justify-center rounded-xl bg-card px-4 py-2.5 text-sm font-semibold text-ink ring-1 ring-line transition-colors hover:bg-sunken"
        >
          {t('landing.pricingGithubCta')} ↗
        </a>
      </article>
    </Card>
  );
}
