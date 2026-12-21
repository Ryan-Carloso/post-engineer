const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const PATH = `/personas/${PERSONA_ID}/identidade`;
const EMPTY_ACCOUNTS = {
  youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [],
  pinterest: [], '3speak': [], rumble: [], fanvue: [], telegram: [], wordpress: [], mastodon: [],
  pinterest: [], '3speak': [], rumble: [], fanvue: [], telegram: [], ghost: [],
  wordpress: [],
};

interface StoredBible {
  version: number;
  [field: string]: unknown;
}

interface BibleState {
  stored: StoredBible | null;
  puts: Array<{ personaId: string; bible: StoredBible | null }>;
  failNextPut: boolean;
}

function mockEditPage(state: BibleState): void {
  cy.intercept('GET', '/api/persona/list', {
    statusCode: 200,
    body: {
      authenticated: true,
      personas: [{ id: PERSONA_ID, name: 'Ana Bible', createdAt: new Date().toISOString(), avatarUrl: '/caracter-samples/file-3.png' }],
    },
  });
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'UC1', channelName: 'Canal Um' }], message: 'ok' },
  });
  cy.intercept('GET', '/api/persona/publishing-accounts*', { statusCode: 200, body: { success: true, defaults: { ...EMPTY_ACCOUNTS, youtube: ['UC1'] } } });
  cy.intercept('GET', '/api/persona/identity-card*', { statusCode: 200, body: { success: true, identityCard: null } });
  cy.intercept('GET', '/api/persona/bible*', (request) => {
    request.reply({ statusCode: 200, body: { success: true, bible: state.stored, bibleUpdatedAt: state.stored === null ? null : '2026-12-01T10:00:00.000Z' } });
  }).as('getBible');
  cy.intercept('PUT', '/api/persona/bible', (request) => {
    const body = request.body as { personaId: string; bible: StoredBible | null };
    state.puts.push(body);
    if (state.failNextPut) {
      state.failNextPut = false;
      request.reply({ statusCode: 500, body: { success: false, error: 'boom' } });
      return;
    }
    state.stored = body.bible;
    request.reply({ statusCode: 200, body: { success: true, bible: body.bible, bibleUpdatedAt: body.bible === null ? null : new Date().toISOString(), version: body.bible === null ? null : 1 } });
  }).as('putBible');
}

function visitEdit(): void {
  cy.visit(PATH);
  cy.location('pathname', { timeout: 15_000 }).then((pathname) => {
    if (pathname === '/landing') {
      cy.loginE2EUser();
      cy.visit(PATH);
    }
  });
  cy.get('#persona-name', { timeout: 15_000 }).should('have.value', 'Ana Bible');
  cy.get('[data-testid="persona-kit"] header a').click();
  cy.get('[data-testid="persona-kit-card-personalidade"]').click();
}

function markdown(): Cypress.Chainable<JQuery<HTMLTextAreaElement>> {
  return cy.get('[data-testid="persona-bible-markdown"]');
}

describe('Persona — bible', () => {
  beforeEach(() => {
    cy.loginE2EUser();
  });

  it('writes markdown, saves it on its own and shows it again after a reload', () => {
    const state: BibleState = { stored: null, puts: [], failNextPut: false };
    mockEditPage(state);

    visitEdit();
    cy.wait('@getBible');
    cy.get('[data-testid="persona-bible"]').scrollIntoView();
    markdown().should('be.enabled').and('have.value', '# Personality\n');

    markdown()
      .clear()
      .type('## Summary{enter}{enter}Ana, 29, ex-bancária que explica dinheiro sem jargão.{enter}{enter}## Tone{enter}{enter}Calorosa e direta.{enter}{enter}## Catchphrases{enter}{enter}- dinheiro parado é dinheiro triste{enter}- pague-se primeiro');
    cy.get('[data-testid="persona-bible-save"]').click();
    cy.wait('@putBible');
    cy.get('[data-testid="persona-bible-saved"]').should('contain.text', 'Personalidade salva.');
    cy.then(() => {
      expect(state.puts).to.deep.equal([
        {
          personaId: PERSONA_ID,
          bible: {
            version: 1,
            summary: 'Ana, 29, ex-bancária que explica dinheiro sem jargão.',
            tone: 'Calorosa e direta.',
            catchphrases: ['dinheiro parado é dinheiro triste', 'pague-se primeiro'],
          },
        },
      ]);
    });

    visitEdit();
    cy.wait('@getBible');
    markdown().should(
      'have.value',
      '# Personality\n\n## Summary\n\nAna, 29, ex-bancária que explica dinheiro sem jargão.\n\n## Tone\n\nCalorosa e direta.\n\n## Catchphrases\n\n- dinheiro parado é dinheiro triste\n- pague-se primeiro\n',
    );
    cy.get('[data-testid="persona-bible"]').filter(':visible').contains('Salva em').scrollIntoView().should('be.visible');
  });

  it('clears the bible when the markdown is emptied', () => {
    const state: BibleState = { stored: { version: 1, tone: 'Calma.' }, puts: [], failNextPut: false };
    mockEditPage(state);

    visitEdit();
    cy.wait('@getBible');
    markdown().should('have.value', '# Personality\n\n## Tone\n\nCalma.\n').clear();
    cy.get('[data-testid="persona-bible-save"]').click();
    cy.wait('@putBible').then(() => {
      expect(state.puts.at(-1)).to.deep.equal({ personaId: PERSONA_ID, bible: null });
    });
  });

  it('blocks a too-long list item and shows a server failure', () => {
    const state: BibleState = { stored: null, puts: [], failNextPut: true };
    mockEditPage(state);

    visitEdit();
    cy.wait('@getBible');
    markdown().clear().type(`## Avoid{enter}{enter}- ${'x'.repeat(201)}`);
    cy.get('[data-testid="persona-bible-save"]').click();
    cy.contains('A personalidade não é válida').should('be.visible');
    cy.then(() => expect(state.puts).to.have.length(0));

    markdown().clear().type('## Avoid{enter}{enter}- promessas de rendimento');
    cy.get('[data-testid="persona-bible-save"]').click();
    cy.wait('@putBible');
    cy.contains('Não conseguimos salvar a personalidade. Tente de novo.').should('be.visible');
  });
});

export {};
