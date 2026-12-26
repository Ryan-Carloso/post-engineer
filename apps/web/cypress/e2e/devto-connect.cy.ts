import { missingNetwork, mockPersonaWithoutNetworks } from '../support/persona-network';

describe('Dev.to — conectar conta na página de contas', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    mockPersonaWithoutNetworks();

    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    }).as('getAccounts');
  });

  function openConnectDialog(): void {
    cy.visit('/accounts');
    cy.wait('@getAccounts');
    missingNetwork('Dev.to').click();
    cy.get('[role="dialog"]').should('be.visible');
  }

  it('exibe o formulário de conexão Dev.to', () => {
    openConnectDialog();

    cy.contains('Conecte sua conta do Dev.to').should('be.visible');
    cy.contains('Chave de API do Dev.to').should('be.visible');
    cy.get('[data-testid="devto-api-key-input"]').should('be.visible');
    cy.get('[data-testid="devto-connect-button"]').should('be.disabled');
  });

  it('mostra a mensagem localizada de chave rejeitada e limpa a chave', () => {
    cy.intercept('POST', '/api/devto-connect', {
      statusCode: 422,
      body: { success: false, error: 'rejected', code: 'DEVTO_CREDENTIAL_REJECTED' },
    }).as('devtoConnect');

    openConnectDialog();
    cy.get('[data-testid="devto-api-key-input"]').type('chave-invalida', { log: false });
    cy.get('[data-testid="devto-connect-button"]').click();
    cy.wait('@devtoConnect');

    cy.get('[data-testid="devto-connect-error"]')
      .should('be.visible')
      .and('contain', 'O Dev.to rejeitou esta chave de API — gere uma nova e tente novamente.');
    cy.get('[data-testid="devto-api-key-input"]').should('have.value', '');
  });

  it('conecta com sucesso e fecha o dialog', () => {
    cy.intercept('POST', '/api/devto-connect', {
      statusCode: 200,
      body: { success: true, accountId: 'row-devto-1' },
    }).as('devtoConnect');

    openConnectDialog();
    cy.get('[data-testid="devto-api-key-input"]').type('chave-valida', { log: false });
    cy.get('[data-testid="devto-connect-button"]').click();
    cy.wait('@devtoConnect');

    cy.get('[role="dialog"]').should('not.exist');
  });
});

export {};
