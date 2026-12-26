import { missingNetwork, mockPersonaWithoutNetworks } from '../support/persona-network';

describe('LinkedIn — accounts page section', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    mockPersonaWithoutNetworks();

    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    }).as('getAccounts');
  });

  it('offers LinkedIn to the persona that does not have it', () => {
    cy.visit('/accounts');
    cy.wait('@getAccounts');
    cy.get('button[aria-label="Adicionar LinkedIn a Ana"]').scrollIntoView().should('be.visible').and('not.be.disabled');
  });

  it('start OAuth calls /api/linkedin-auth/start and surfaces missing-credentials error', () => {
    cy.intercept('GET', '/api/linkedin-auth/start', {
      statusCode: 500,
      body: {
        success: false,
        error: 'LinkedIn credentials are not configured (LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET).',
      },
    }).as('linkedinStart');

    cy.visit('/accounts');
    cy.wait('@getAccounts');
    missingNetwork('LinkedIn').click();
    cy.wait('@linkedinStart');
    cy.contains('LinkedIn credentials are not configured').should('be.visible');
  });
});

export {};
