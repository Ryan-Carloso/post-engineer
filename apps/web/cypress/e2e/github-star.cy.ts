const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

function mockAccountSeen(seen: boolean): void {
  cy.intercept('GET', '**/auth/v1/user*', {
    statusCode: 200,
    body: {
      id: 'e2e-user',
      email: 'e2e@example.com',
      user_metadata: seen ? { github_star_prompt_seen: true } : {},
    },
  }).as('accountUser');
  cy.intercept('PUT', '**/auth/v1/user*', {
    statusCode: 200,
    body: { id: 'e2e-user', user_metadata: { github_star_prompt_seen: true } },
  }).as('markSeen');
}

function mockPersonas(): void {
  cy.intercept('GET', '/api/persona/list', {
    statusCode: 200,
    body: {
      authenticated: true,
      personas: [{ id: PERSONA_ID, name: 'Emma Kit', createdAt: new Date().toISOString() }],
    },
  });
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [], message: 'ok' },
  });
}

function visitPersonas(pending: boolean): void {
  cy.visit('/personas', {
    onBeforeLoad: (win) => {
      win.localStorage.removeItem('github-star-prompt-seen');
      if (pending) win.sessionStorage.setItem('github-star-prompt-pending', '1');
    },
  });
  cy.contains('Emma Kit', { timeout: 15_000 }).should('be.visible');
}

describe('GitHub star prompt', () => {
  beforeEach(() => {
    cy.viewport(1280, 900);
    cy.loginE2EUser();
    mockPersonas();
  });

  it('asks once on the landing page after the first persona, then never again', () => {
    mockAccountSeen(false);
    visitPersonas(true);
    cy.contains('[role="dialog"]', 'Curtiu o Post Engineer?').should('be.visible');
    cy.contains('[role="dialog"] a', 'Dar uma estrela').should(
      'have.attr',
      'href',
      'https://github.com/Ryan-Carloso/post-engineer',
    );
    cy.contains('[role="dialog"] button', 'Agora não').click();
    cy.get('[role="dialog"]').should('not.exist');
    cy.window().should((win) => {
      expect(win.localStorage.getItem('github-star-prompt-seen')).to.eq('1');
      assert.isNull(win.sessionStorage.getItem('github-star-prompt-pending'));
    });
    cy.reload();
    cy.contains('Emma Kit', { timeout: 15_000 }).should('be.visible');
    cy.get('[role="dialog"]').should('not.exist');
  });

  it('does not ask when the account already saw it', () => {
    mockAccountSeen(true);
    visitPersonas(true);
    cy.wait('@accountUser');
    cy.get('[role="dialog"]').should('not.exist');
  });

  it('does not ask when the account cannot be read', () => {
    cy.intercept('GET', '**/auth/v1/user*', {
      statusCode: 500,
      body: { message: 'account read down' },
    }).as('accountUser');
    visitPersonas(true);
    cy.wait('@accountUser');
    cy.get('[role="dialog"]').should('not.exist');
  });

  it('still asks when marking the account seen fails', () => {
    mockAccountSeen(false);
    cy.intercept('PUT', '**/auth/v1/user*', {
      statusCode: 500,
      body: { message: 'account write down' },
    });
    visitPersonas(true);
    cy.contains('[role="dialog"]', 'Curtiu o Post Engineer?').should('be.visible');
    cy.contains('[role="dialog"] button', 'Agora não').click();
    cy.get('[role="dialog"]').should('not.exist');
  });

  it('does not ask when nothing is pending', () => {
    mockAccountSeen(false);
    visitPersonas(false);
    cy.get('[role="dialog"]').should('not.exist');
  });
});

export {};
