'use client';

import type { ReactNode } from 'react';
import Image from 'next/image';
import { ProviderIcon } from '@/components/provider-icon';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import type { SocialProvider } from '@/lib/contracts/providers';

const POST_SAMPLES: readonly {
  persona: string;
  photo: string;
  title: TranslationKey;
  time: string;
  networks: readonly SocialProvider[];
}[] = [
  { persona: 'Luna', photo: '/caracter-samples/file-3.png', title: 'landing.mockPost1', time: '09:00', networks: ['fanvue', 'youtube'] },
  { persona: 'Atlas', photo: '/caracter-samples/file-2.png', title: 'landing.mockPost2', time: '12:30', networks: ['youtube', 'linkedin'] },
  { persona: 'Nina', photo: '/caracter-samples/file-5.png', title: 'landing.mockPost3', time: '18:00', networks: ['bluesky', 'pinterest'] },
];

export function PersonaMockup(): ReactNode {
  const { t } = useI18n();
  return (
    <div className="mx-auto w-full max-w-lg rounded-3xl bg-card p-6 shadow-xl ring-1 ring-hairline sm:p-8">
      <p className="text-3xl font-semibold tracking-tight text-ink">{t('landing.mockHeadline')}</p>
      <p className="mt-6 text-base font-semibold text-ink">{t('landing.mockToday')}</p>
      <ul className="mt-3 space-y-4">
        {POST_SAMPLES.map((post) => (
          <li key={post.persona} className="flex items-center gap-4">
            <Image src={post.photo} alt="" width={64} height={64} className="size-16 shrink-0 rounded-xl object-cover" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-medium text-ink">{t(post.title)}</p>
              <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-text [&_svg]:size-4">
                {post.networks.map((provider) => <ProviderIcon key={provider} provider={provider} />)}
                {post.persona}
              </p>
            </div>
            <span className="text-sm text-muted-text tabular-nums">{post.time}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
