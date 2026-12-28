const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const EMPTY_ACCOUNTS = {
  youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [],
  pinterest: [], '3speak': [], fanvue: [], telegram: [], tumblr: [], ghost: [],
  wordpress: [], blogger: [], mastodon: [], devto: [], hashnode: [],
};

function mockKit(): void {
  cy.intercept('GET', '/api/persona/list', {
    statusCode: 200,
    body: {
      authenticated: true,
      personas: [
        { id: PERSONA_ID, name: 'Emma Kit', createdAt: new Date().toISOString(), avatarUrl: '/caracter-samples/file-3.png', boundAccounts: { ...EMPTY_ACCOUNTS, youtube: ['UC1'] } },
        { id: OTHER_ID, name: 'Lucas Kit', createdAt: new Date().toISOString() },
      ],
    },
  });
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: {
      authenticated: true,
      accounts: [
        { provider: 'youtube', recordId: 'r1', channelId: 'UC1', channelName: 'Canal Um' },
        { provider: 'bluesky', recordId: 'r2', did: 'did:plc:livre', handle: 'livre.bsky.social' },
      ],
      message: 'ok',
    },
  });
  cy.intercept('GET', '/api/persona/publishing-accounts*', { statusCode: 200, body: { success: true, defaults: { ...EMPTY_ACCOUNTS, youtube: ['UC1'] } } });
  cy.intercept('GET', '/api/metrics/persona-series*', {
    statusCode: 200,
    body: {
      success: true, period: '7d', days: ['2026-12-24', '2026-12-25', '2026-12-26'],
      networks: [{ provider: 'youtube', views: [100, null, 59], interactions: [40, null, 24], dataThrough: '2026-12-26' }],
      posts: [],
      whop: { connected: false, days: ['2026-12-24', '2026-12-25', '2026-12-26'], sales: [0, 0, 0], totalSales: 0, revenue: [] },
    },
  }).as('series');
  cy.intercept('GET', '/api/prompts*', { statusCode: 200, body: { success: true, prompts: [] } });
}

function visitKit(path: string): void {
  cy.visit(path);
  cy.location('pathname', { timeout: 15_000 }).then((pathname) => {
    if (pathname === '/landing') {
      cy.loginE2EUser();
      cy.visit(path);
    }
  });
  cy.get('[data-testid="persona-kit"]', { timeout: 15_000 }).should('contain', 'Emma Kit');
}

for (const viewport of [{ name: 'mobile', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 900 }]) {
  describe(`Persona kit — ${viewport.name}`, () => {
    beforeEach(() => {
      cy.viewport(viewport.width, viewport.height);
      cy.loginE2EUser();
      mockKit();
    });

    it('shows the header editor and the metrics panel without horizontal scroll', () => {
      visitKit(`/personas/${PERSONA_ID}`);
      cy.document().then((doc) => {
        expect(doc.documentElement.scrollWidth).to.be.at.most(viewport.width);
      });
      cy.get('[data-testid="persona-voice"]').should('not.exist');
      cy.get('[data-testid="persona-profile"]').should('not.exist');
      cy.get('[data-testid="persona-metrics-panel"]').should('be.visible');
      cy.get('[data-testid="persona-metrics-chart"]').should('be.visible');
      cy.get('[data-testid="persona-edit"]').click();
      cy.get('#persona-name').should('have.value', 'Emma Kit');
      cy.get('[data-testid="persona-save-bar"]').should('not.exist');
      cy.get('#persona-name').type(' Rose');
      cy.get('[data-testid="persona-save-bar"]').should('be.visible');
    });

    it('says a day has no data when pointing at it on the chart', () => {
      visitKit(`/personas/${PERSONA_ID}`);
      cy.get('[data-testid="persona-metrics-chart"] .recharts-line').should('exist');
      cy.get('[data-testid="persona-metrics-chart"] .recharts-wrapper').trigger('mousemove', 'center');
      cy.get('.recharts-tooltip-wrapper').should('contain', '25 de dez').and('contain', 'ainda sem dados deste dia');
      cy.get<HTMLElement>('[data-testid="persona-metrics-chart"] .recharts-wrapper').then(($chart) => {
        cy.wrap($chart).trigger('mousemove', $chart[0].clientWidth - 24, 100);
      });
      cy.get('.recharts-tooltip-wrapper').should('contain', '26 de dez').and('contain', '59');
    });

    it('loads the dates picked in the calendar', () => {
      visitKit(`/personas/${PERSONA_ID}`);
      cy.contains('button', 'Escolher datas').click();
      cy.get('[data-slot="calendar"] .rdp-button_previous').click();
      cy.contains('[data-slot="calendar"] button', /^20$/).click();
      cy.contains('Agora escolha o último dia.').should('be.visible');
      cy.contains('[data-slot="calendar"] button', /^10$/).click();
      cy.location('search').should((search) => {
        const query = new URLSearchParams(search);
        expect(query.get('period')).to.equal('custom');
        expect(query.get('from')).to.match(/-10$/);
        expect(query.get('to')).to.match(/-20$/);
      });
      cy.get('@series.all').should((calls) => {
        expect(JSON.stringify(calls)).to.contain('period=custom');
      });
      cy.get('[data-slot="calendar"]').should('not.exist');
      cy.get('button[aria-pressed="true"]').contains(/^10 de .* – 20 de /).should('be.visible').click();
      cy.get('[data-slot="calendar"] [data-range-start="true"]').should('have.text', '10');
      cy.get('[data-slot="calendar"] [data-range-end="true"]').should('have.text', '20');
    });

    it('redirects the old edit links into the kit', () => {
      visitKit(`/persona?edit=${PERSONA_ID}`);
      cy.location('pathname').should('eq', `/personas/${PERSONA_ID}`);
      for (const step of ['edit', 'contas', 'resultados']) {
        visitKit(`/personas/${PERSONA_ID}/${step}`);
        cy.location('pathname').should('eq', `/personas/${PERSONA_ID}`);
      }
    });
  });
}

describe('Personas list and create page', () => {
  beforeEach(() => {
    cy.viewport(1280, 900);
    cy.loginE2EUser();
    mockKit();
  });

  it('shows bound accounts, warns on unbound personas and deletes from the persona page after typing the name', () => {
    cy.intercept('GET', '/api/persona/list', {
      statusCode: 200,
      body: {
        authenticated: true,
        personas: [
          {
            id: PERSONA_ID,
            name: 'Emma Kit',
            createdAt: new Date().toISOString(),
            boundAccounts: { ...EMPTY_ACCOUNTS, youtube: ['UC1'] },
          },
          { id: OTHER_ID, name: 'Lucas Kit', createdAt: new Date().toISOString() },
        ],
      },
    });
    cy.intercept('GET', '/api/persona/delete-preview*', {
      statusCode: 200,
      body: { success: true, counts: { schedules: 1, upcomingSlots: 2, publishedSlots: 3, failedSlots: 0 } },
    });
    cy.intercept('DELETE', '/api/persona?personaId=*', { statusCode: 200, body: { success: true } }).as('deletePersona');
    cy.visit('/personas');
    cy.contains('h1', 'Canais').should('be.visible');
    cy.contains('Emma Kit').should('be.visible');
    cy.contains('1 rede conectada').should('be.visible');
    cy.contains('Faltam 16 redes').should('be.visible');
    cy.contains('Nenhuma conta ligada').should('be.visible');
    cy.contains('a', 'Emma Kit').click();
    cy.get('[data-testid="persona-edit"]', { timeout: 15_000 }).click();
    cy.contains('button', 'Deletar persona').scrollIntoView().click();
    cy.get('[role="alertdialog"]').should('be.visible');
    cy.get('#delete-persona-confirm-name').type('Emma Kit');
    cy.contains('[role="alertdialog"] button', 'Deletar').click();
    cy.wait('@deletePersona');
    cy.location('pathname').should('eq', '/personas');
    cy.get('[role="alertdialog"]').should('not.exist');
  });

  it('adds a free account to a persona from the list', () => {
    cy.intercept('PUT', '/api/persona/publishing-accounts*', { statusCode: 200, body: { success: true } }).as('saveAccounts');
    cy.visit('/personas');
    cy.get('button[aria-label="Usar @livre.bsky.social do Bluesky em Emma Kit"]').click();
    cy.wait('@saveAccounts').then(({ request }) => {
      expect(request.url).to.contain(PERSONA_ID);
      expect(request.body.accounts.bluesky).to.deep.equal(['did:plc:livre']);
    });
  });

  it('creates the first persona on the same page', () => {
    let created = false;
    cy.intercept('GET', '/api/persona/list', (req) => {
      const personas = created ? [{ id: PERSONA_ID, name: 'Emma Kit', createdAt: new Date().toISOString() }] : [];
      req.reply({ statusCode: 200, body: { authenticated: true, personas } });
    });
    cy.intercept('POST', '/api/persona', (req) => {
      created = true;
      req.reply({ statusCode: 200, body: { success: true, personaId: PERSONA_ID } });
    }).as('createPersona');
    cy.visit('/personas');
    cy.contains('Você ainda não tem personas').should('be.visible');
    cy.get('#new-persona-name').type('Emma Kit');
    cy.get('button[aria-label="Usar @livre.bsky.social do Bluesky em Emma Kit"]').click();
    cy.contains('button', 'Criar persona').click();
    cy.wait('@createPersona');
    cy.location('pathname').should('eq', '/personas');
    cy.get('[data-testid="new-persona"]').should('not.exist');
    cy.contains('h2', 'Emma Kit').should('be.visible');
  });

  it('shows a loading status while loading, then an error with retry that recovers', () => {
    let fail = true;
    cy.intercept('GET', '/api/persona/list', (req) => {
      if (fail) {
        req.reply({ statusCode: 500, body: { success: false } });
      } else {
        req.reply({
          statusCode: 200,
          body: {
            authenticated: true,
            personas: [{ id: PERSONA_ID, name: 'Emma Kit', createdAt: new Date().toISOString() }],
          },
        });
      }
    }).as('personaList');

    cy.visit('/personas');
    cy.get('[role="status"]').should('exist');
    cy.wait('@personaList');
    cy.wait('@personaList');
    cy.contains('Não foi possível carregar suas personas.', { timeout: 15_000 }).should('be.visible');

    cy.then(() => {
      fail = false;
    });
    cy.contains('button', 'Tentar novamente').click();
    cy.wait('@personaList');
    cy.contains('Emma Kit', { timeout: 15_000 }).should('be.visible');
  });
});

export {};
