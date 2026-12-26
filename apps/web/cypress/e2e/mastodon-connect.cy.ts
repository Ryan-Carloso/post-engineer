import { missingNetwork, mockPersonaWithoutNetworks } from '../support/persona-network';

describe('Mastodon — conectar conta na página de contas', () => {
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
    missingNetwork('Mastodon').click();
    cy.get('[role="dialog"]').should('be.visible');
  }

  it('exibe o formulário de conexão Mastodon', () => {
    openConnectDialog();

    cy.contains('Conectar uma conta Mastodon').should('be.visible');
    cy.contains('Instância Mastodon (ex.: mastodon.social)').should('be.visible');
    cy.get('[data-testid="mastodon-instance-input"]').should('be.visible');
    cy.get('[data-testid="mastodon-connect-button"]').should('be.disabled');
  });

  it('mostra a mensagem localizada de host bloqueado e mantém o dialog aberto', () => {
    cy.intercept('POST', '/api/mastodon-connect/start', {
      statusCode: 422,
      body: { success: false, error: 'blocked', code: 'MASTODON_HOST_BLOCKED' },
    }).as('mastodonStart');

    openConnectDialog();
    cy.get('[data-testid="mastodon-instance-input"]').type('localhost');
    cy.get('[data-testid="mastodon-connect-button"]').click();
    cy.wait('@mastodonStart');

    cy.get('[data-testid="mastodon-connect-error"]')
      .should('be.visible')
      .and('contain', 'Esse host Mastodon não é permitido. Use o endereço HTTPS público da sua instância.');
    cy.get('[data-testid="mastodon-instance-input"]').should('have.value', 'localhost');
  });
});

export {};
