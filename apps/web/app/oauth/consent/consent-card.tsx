'use client';

import { OAUTH_PERSONA_NOTICE } from '@/lib/oauth/oauth-persona-notice';
import type { RedirectDestination } from '@/lib/oauth/redirect-uri';
import { Button } from '@/components/ui/button';

export function OAuthConsentCard({
  token,
  displayName,
  email,
  scopes,
  destination,
}: {
  token: string;
  displayName: string;
  email: string | undefined;
  scopes: string[];
  destination: RedirectDestination;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-5 py-12">
      <div className="w-full max-w-md rounded-3xl border border-hairline bg-card p-8 shadow-[0_20px_60px_rgba(20,32,51,0.08)] sm:p-10">
        <h1 className="text-2xl font-bold tracking-tight text-ink">
          Conectar {displayName}?
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-text">
          Este aplicativo quer agir no seu Post Engineer (criar personas, publicar e agendar
          posts) com a sua conta <span className="font-medium text-ink">{email ?? 'conta desconhecida'}</span>.
        </p>
        <div
          data-testid="oauth-destination"
          className="mt-3 rounded-xl bg-surface px-4 py-3 text-sm leading-relaxed text-ink ring-1 ring-hairline"
        >
          <p>
            {destination.isLocal
              ? 'O acesso será entregue a um programa neste computador:'
              : 'O acesso será entregue a este endereço:'}
          </p>
          <p className="mt-1 font-semibold break-all">{destination.host}</p>
          <p className="mt-1 text-muted-text">
            Aplicativo não verificado: o nome foi informado por ele mesmo. Autorize só se você
            reconhece este endereço.
          </p>
        </div>
        <p
          data-testid="oauth-persona-notice"
          className="mt-3 rounded-xl bg-surface px-4 py-3 text-sm leading-relaxed text-ink ring-1 ring-hairline"
        >
          {OAUTH_PERSONA_NOTICE}
        </p>
        {scopes.length > 0 ? (
          <ul className="mt-5 space-y-2">
            {scopes.map((scope) => (
              <li
                key={scope}
                className="rounded-xl bg-surface px-4 py-2.5 text-sm font-medium text-ink ring-1 ring-hairline"
              >
                <code>{scope}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-5 text-sm text-muted-text">Nenhum escopo solicitado</p>
        )}
        <form method="POST" action="/oauth/approve" className="mt-7 flex flex-col gap-3">
          <input type="hidden" name="request" value={token} />
          <Button variant="ghost"
            type="submit"
            name="decision"
            value="approve"
            className="w-full rounded-2xl bg-brand px-4 py-3.5 text-sm font-semibold text-white transition-all hover:-translate-y-px hover:bg-brand-hover sm:text-base"
          >
            Autorizar acesso
          </Button>
          <Button variant="ghost"
            type="submit"
            name="decision"
            value="deny"
            className="w-full rounded-2xl border border-hairline bg-card px-4 py-3.5 text-sm font-semibold text-ink transition-all hover:border-line sm:text-base"
          >
            Negar
          </Button>
        </form>
      </div>
    </div>
  );
}
