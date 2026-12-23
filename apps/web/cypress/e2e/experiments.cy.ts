const PERSONA_ID = '11111111-2222-4333-8444-555555555555';
const RESULTS_PATH = `/personas/${PERSONA_ID}/resultados?view=experiments`;

const COMPARISON = {
  success: true,
  window: '7d',
  truncated: false,
  accounts: [
    {
      provider: 'youtube',
      accountId: 'yt-1',
      videos: 12,
      baselineViews: 900,
      prompts: [
        {
          versionId: '11111111-1111-4111-8111-111111111111',
          slug: 'calm-hook',
          title: 'Calm hook',
          version: 2,
          hash: null,
          source: 'user',
          videos: 6,
          views: [400, 900, 1500, 1800, 2100, 2400],
          medianViews: 1500,
          publishFailures: { failed: 1, attempted: 4 },
          lift: 1.5,
          pValue: 0.03,
          label: 'clear',
          direction: 'above',
        },
        {
          versionId: '22222222-2222-4222-8222-222222222222',
          slug: 'story-first-reels',
          title: 'Story first',
          version: 1,
          hash: null,
          source: 'official',
          videos: 6,
          views: [200, 400, 600, 700, 800, 900],
          medianViews: 600,
          publishFailures: { failed: 0, attempted: 3 },
          lift: 0.7,
          pValue: 0.2,
          label: 'no_signal',
          direction: 'below',
        },
      ],
    },
  ],
};

function interceptShell(): void {
  cy.intercept('GET', '/api/persona/list', {
    statusCode: 200,
    body: { authenticated: true, personas: [{ id: PERSONA_ID, name: 'Alpha' }] },
  });
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [], message: 'ok' },
  });
  cy.intercept('GET', '/api/schedule', { statusCode: 200, body: { success: true, schedules: [] } });
  cy.intercept('GET', '/api/schedule/status**', { statusCode: 200, body: { success: true, upcoming: [], recent: [] } });
}

describe('experiments page (prompt comparison)', () => {
  beforeEach(() => {
    cy.viewport(1280, 1100);
    cy.loginE2EUser();
    interceptShell();
  });

  it('shows each prompt of the account with its lift and label', () => {
    cy.intercept('GET', `/api/experiments?window=7d&personaId=${PERSONA_ID}`, { statusCode: 200, body: COMPARISON }).as('getComparison');
    cy.visit(RESULTS_PATH);
    cy.wait('@getComparison');

    cy.get('[data-testid="persona-metrics"]').should('be.visible');
    cy.contains('[role="tab"]', 'Experimentos').should('have.attr', 'data-state', 'active');
    cy.contains('Calm hook').should('be.visible');
    cy.contains('Story first').should('be.visible');
    cy.contains('Oficial').should('be.visible');
    cy.contains('Claro').should('be.visible');
    cy.contains('Sem diferença ainda').should('be.visible');
    cy.contains('1,5×').should('be.visible');
    cy.contains('12 vídeos · mediana de 900 views').should('be.visible');
  });

  it('switches the window to 28d', () => {
    cy.intercept('GET', `/api/experiments?window=7d&personaId=${PERSONA_ID}`, { statusCode: 200, body: COMPARISON }).as('getComparison');
    cy.intercept('GET', `/api/experiments?window=28d&personaId=${PERSONA_ID}`, { statusCode: 200, body: { ...COMPARISON, window: '28d' } }).as('get28d');
    cy.visit(RESULTS_PATH);
    cy.wait('@getComparison');

    cy.contains('[role="tab"]', '28d').click();
    cy.wait('@get28d');
    cy.contains('[role="tab"]', '28d').should('have.attr', 'data-state', 'active');
  });

  it('keeps the chosen tab in the URL when switching between performance and experiments', () => {
    cy.intercept('GET', '/api/metrics/last-24h**', {
      statusCode: 200,
      body: {
        success: true,
        totals: { views: 0, engagement: 0, videos: 0, measurements: 0 },
        skipped: { noBaseline: 0, stale: 0 },
        counterResets: 0,
        truncated: false,
        asOf: null,
        rows: [],
      },
    }).as('getLast24h');
    cy.intercept('GET', `/api/experiments?window=7d&personaId=${PERSONA_ID}`, { statusCode: 200, body: COMPARISON }).as('getComparison');
    cy.visit(`/personas/${PERSONA_ID}/resultados`);
    cy.wait('@getLast24h');

    cy.contains('[role="tab"]', 'Experimentos').click();
    cy.wait('@getComparison');
    cy.location('search').should('eq', '?view=experiments');
    cy.contains('Calm hook').scrollIntoView().should('be.visible');

    cy.contains('[role="tab"]', 'Desempenho').click();
    cy.location('search').should('eq', '');
    cy.contains('[role="tab"]', 'Desempenho').should('have.attr', 'data-state', 'active');
    cy.contains('Calm hook').should('not.exist');
  });

  it('shows the empty state when no video names a prompt', () => {
    cy.intercept('GET', `/api/experiments?window=7d&personaId=${PERSONA_ID}`, { statusCode: 200, body: { ...COMPARISON, accounts: [] } }).as('getComparison');
    cy.visit(RESULTS_PATH);
    cy.wait('@getComparison');

    cy.contains('Nenhum experimento ainda').should('be.visible');
  });

  it('shows the error state with a retry when the read fails', () => {
    cy.intercept('GET', `/api/experiments?window=7d&personaId=${PERSONA_ID}`, { statusCode: 500, body: { success: false, error: 'down' } }).as('getComparison');
    cy.visit(RESULTS_PATH);
    cy.wait('@getComparison');

    cy.contains('Não foi possível carregar os experimentos').should('be.visible');
    cy.contains('button', 'Tentar de novo').should('be.visible');
  });
});

export {};
