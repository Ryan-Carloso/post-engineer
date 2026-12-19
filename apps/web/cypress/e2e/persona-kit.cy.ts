const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const EMPTY_ACCOUNTS = {
  youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [],
  pinterest: [], '3speak': [], rumble: [], fanvue: [], telegram: [],
};
const STEPS = ['pipeline', 'identidade', 'personalidade', 'roteiros', 'contas', 'resultados'] as const;

function mockKit(): void {
  cy.intercept('GET', '/api/persona/list', {
    statusCode: 200,
    body: {
      authenticated: true,
      personas: [
        { id: PERSONA_ID, name: 'Emma Kit', createdAt: new Date().toISOString(), avatarUrl: '/caracter-samples/file-3.png' },
        { id: OTHER_ID, name: 'Lucas Kit', createdAt: new Date().toISOString() },
      ],
    },
  });
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'UC1', channelName: 'Canal Um' }], message: 'ok' },
  });
  cy.intercept('GET', '/api/persona/publishing-accounts*', { statusCode: 200, body: { success: true, defaults: { ...EMPTY_ACCOUNTS, youtube: ['UC1'] } } });
  cy.intercept('GET', '/api/persona/identity-card*', { statusCode: 200, body: { success: true, identityCard: null } });
  cy.intercept('GET', '/api/persona/bible*', { statusCode: 200, body: { success: true, bible: { version: 1, summary: 'Coach de corrida' }, bibleUpdatedAt: '2026-12-01T10:00:00.000Z' } });
  cy.intercept('GET', '/api/persona/memory*', { statusCode: 200, body: { success: true, memories: [], total: 0 } });
  cy.intercept('GET', '/api/persona/pipeline*', { statusCode: 404, body: { success: false } });
}

function visitKit(path: string): void {
  cy.visit(path);
  cy.location('pathname', { timeout: 15_000 }).then((pathname) => {
    if (pathname === '/landing') {
      cy.loginE2EUser();
      cy.visit(path);
    }
  });
  cy.get('[data-testid="persona-kit-name"]', { timeout: 15_000 }).should('have.text', 'Emma Kit');
}

function step(name: (typeof STEPS)[number]): Cypress.Chainable<JQuery<HTMLElement>> {
  return cy.get(`[data-testid="persona-kit-step-${name}"]`);
}

for (const viewport of [{ name: 'mobile', width: 390, height: 844, columns: 3 }, { name: 'desktop', width: 1280, height: 900, columns: 6 }]) {
  describe(`Persona kit — ${viewport.name}`, () => {
    beforeEach(() => {
      cy.viewport(viewport.width, viewport.height);
      cy.loginE2EUser();
      mockKit();
    });

    it('opens on pipeline and lays out the six steps without horizontal scroll', () => {
      visitKit(`/personas/${PERSONA_ID}`);
      cy.location('pathname').should('eq', `/personas/${PERSONA_ID}/pipeline`);
      step('pipeline').should('have.attr', 'aria-current', 'step');
      step('identidade').click();
      step('personalidade').should('have.attr', 'data-state', 'done');
      step('contas').should('have.attr', 'data-state', 'done');
      cy.get('#persona-name').should('have.value', 'Emma Kit');
      cy.get('[data-testid="persona-kit-step-identidade"]').then(($first) => {
        const first = $first[0];
        if (first === undefined) throw new Error('identidade step is missing');
        const top = first.getBoundingClientRect().top;
        const sameRow = STEPS.filter((name) => {
          const el = first.ownerDocument.querySelector(`[data-testid="persona-kit-step-${name}"]`);
          return el !== null && Math.abs(el.getBoundingClientRect().top - top) < 2;
        });
        expect(sameRow).to.have.lengthOf(viewport.columns);
      });
      cy.document().then((doc) => {
        expect(doc.documentElement.scrollWidth).to.be.at.most(viewport.width);
      });
    });

    it('moves between steps and keeps the step when switching persona', () => {
      visitKit(`/personas/${PERSONA_ID}/identidade`);
      step('contas').click();
      cy.location('pathname').should('eq', `/personas/${PERSONA_ID}/contas`);
      cy.get('#persona-name').should('not.be.visible');
      step('personalidade').click();
      cy.get('[data-testid="persona-bible-summary"]').should('have.value', 'Coach de corrida');
      cy.get('[data-testid="persona-kit-switch"]').click();
      cy.contains('[role="option"]', 'Lucas Kit').click();
      cy.location('pathname').should('eq', `/personas/${OTHER_ID}/personalidade`);
    });

    it('redirects the old edit links into the kit', () => {
      visitKit(`/persona?edit=${PERSONA_ID}`);
      cy.location('pathname').should('eq', `/personas/${PERSONA_ID}/identidade`);
      visitKit(`/personas/${PERSONA_ID}/edit`);
      cy.location('pathname').should('eq', `/personas/${PERSONA_ID}/identidade`);
    });
  });
}

describe('Personas list and create page', () => {
  beforeEach(() => {
    cy.viewport(1280, 900);
    cy.loginE2EUser();
    mockKit();
  });

  it('shows bound accounts, warns on unbound personas and deletes after typing the name', () => {
    cy.intercept('GET', '/api/persona/list', {
      statusCode: 200,
      body: {
        authenticated: true,
        personas: [
          {
            id: PERSONA_ID,
            name: 'Emma Kit',
            createdAt: new Date().toISOString(),
            boundAccounts: { ...EMPTY_ACCOUNTS, youtube: ['UC1', 'UC2'], instagram: ['ig1'] },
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
    cy.contains('h1', 'Personas').should('be.visible');
    cy.contains('Emma Kit').should('be.visible');
    cy.contains('×2').should('be.visible');
    cy.contains('Nenhuma conta ligada').should('be.visible');
    cy.get('button[aria-label="Deletar persona"]').first().click();
    cy.get('[role="alertdialog"]').should('be.visible');
    cy.get('#delete-persona-confirm-name').type('Emma Kit');
    cy.contains('[role="alertdialog"] button', 'Deletar').click();
    cy.wait('@deletePersona');
    cy.get('[role="alertdialog"]').should('not.exist');
  });

  it('shows the empty state and opens the create page from it', () => {
    cy.intercept('GET', '/api/persona/list', { statusCode: 200, body: { authenticated: true, personas: [] } });
    cy.visit('/personas');
    cy.contains('Você ainda não tem personas').should('be.visible');
    cy.contains('a', 'Criar primeira persona').click();
    cy.location('pathname').should('eq', '/persona');
    cy.contains('h1', 'Criar persona').should('be.visible');
    cy.get('#persona-name').should('be.visible');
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
