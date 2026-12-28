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

  it('start OAuth calls /api/linkedin-auth/start and surfaces not-configured warning', () => {
    cy.intercept('GET', '/api/linkedin-auth/start', {
      statusCode: 409,
      body: {
        success: false,
        error: 'LinkedIn is not configured on this server yet.',
        code: 'PROVIDER_NOT_CONFIGURED',
        provider: 'linkedin',
      },
    }).as('linkedinStart');

    cy.visit('/accounts');
    cy.wait('@getAccounts');
    missingNetwork('LinkedIn').click();
    cy.wait('@linkedinStart');
    cy.contains('section', 'LinkedIn').within(() => {
      cy.contains('LinkedIn is not configured on this server yet.').should('be.visible');
    });
  });
});

export {};
