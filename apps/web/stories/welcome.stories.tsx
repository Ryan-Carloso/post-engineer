import type { Meta, StoryObj } from '@storybook/react-vite';

const meta = {
  title: 'Welcome/Coverage',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

const QUEUE = [
  'landing — extrair seções inline de app/landing/page.tsx',
  'login — página e estados de erro',
  '(main) posts — calendário, posts/new, posts/[id], posts/review, posts/scripts',
  '(main) accounts e account — seções por provedor',
  '(main) personas e personas/[id]/[step] — editor e pipeline',
  '(main) persona — editor legado',
  '(main) metrics — dashboard e gráficos',
  'recipes e recipes/[slug]',
  'docs e help — DocArticle',
  'oauth/consent, privacy e terms — LegalPage',
];

const COVERED = [
  'Skeletons: blocos, PageLoading, Boneyard e todas as rotas',
  'UI primitives: Button, Badge, Card, Avatar, StatTile, EmptyState, PageHeader, ThemeToggle',
  'UI form: Label, Switch, CheckboxTileGroup, RadioCardGroup, SelectField, Separator, Tabs',
  'UI overlays: Dialog, Popover, Sheet, DropdownMenu, ConfirmDialog, SidePanel, Calendar, Command',
  'UI data: BetaUsageCard, CommunityLinks, AgentLogos, AppLogo, VersionBadge, WhatsApp, Pricing, TextDiff, Retention, ScriptReview, ApiKeyCreated, McpDocs',
  'Components: ProviderIcon, ProviderBrandIcon, PersonaAvatar, CalendarLoadingBar, ThemeSwitcher, SiteFooter, NotFoundView',
];

export const Coverage: StoryObj = {
  name: 'Coverage',
  render: () => (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-primary">Storybook local do Post Engineer</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-text">
          Ambiente local de teste visual. Nenhum componente é publicado como lib: as stories importam os componentes
          reais de <code className="font-mono">apps/web</code> com o tema claro e escuro do produto.
        </p>
        <p className="mt-2 font-mono text-xs text-muted-text">
          pnpm storybook:web → http://localhost:6006
        </p>
      </div>
      <div>
        <h2 className="text-base font-semibold text-primary">Coberto nesta fundação</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {COVERED.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
      <div>
        <h2 className="text-base font-semibold text-primary">Fila: um PR por página</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          {QUEUE.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
        <p className="mt-2 text-sm text-muted-text">
          Cada PR de página extrai as peças inline para componentes nomeados, adiciona as stories delas e mantém o
          comportamento igual, com testes verdes.
        </p>
      </div>
    </div>
  ),
};
