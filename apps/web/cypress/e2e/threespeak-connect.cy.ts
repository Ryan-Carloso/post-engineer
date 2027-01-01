import { missingNetwork, mockPersonaWithoutNetworks } from '../support/persona-network';

describe('3Speak — conectar conta na página de contas', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    mockPersonaWithoutNetworks();

    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    }).as('getAccounts');
  });

  function openConnectDialog(accountsConnected = false): void {
    cy.visit('/accounts');
    cy.wait(accountsConnected ? '@getAccountsThreespeak' : '@getAccounts');
    missingNetwork('3Speak').click();
    cy.get('[role="dialog"]').should('be.visible');
  }

  it('exibe dialog de conexão 3Speak com formulário quando não há contas', () => {
    openConnectDialog();

    cy.get('[data-testid="threespeak-handle-input"]').should('be.visible');
    cy.get('[data-testid="threespeak-password-input"]').should('be.visible');
    cy.get('[data-testid="threespeak-connect-button"]').should('be.visible');
    cy.contains('posting key').should('exist');
  });

  it('botão fica desabilitado sem usuário ou sem posting key', () => {
    openConnectDialog();

    cy.get('[data-testid="threespeak-connect-button"]').should('be.disabled');
    cy.get('[data-testid="threespeak-handle-input"]').type('alice');
    cy.get('[data-testid="threespeak-connect-button"]').should('be.disabled');
    cy.get('[data-testid="threespeak-password-input"]').type('5K-posting-key');
    cy.get('[data-testid="threespeak-connect-button"]').should('not.be.disabled');
  });

  it('conecta com sucesso e mostra o usuário conectado', () => {
    cy.intercept('POST', '/api/threespeak-connect', {
      statusCode: 200,
      body: { success: true, accountId: 'row-1', username: 'alice' },
    }).as('threespeakConnect');

    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: {
        authenticated: true,
        message: 'ok',
        accounts: [
          {
            recordId: 'row-1',
            providerAccountId: 'alice',
            accountName: 'Alice',
            connectedAt: 1_700_000_000_000,
            lastUsed: 1_700_000_000_000,
            provider: '3speak',
          },
        ],
      },
    }).as('getAccountsThreespeak');

    openConnectDialog(true);

    cy.get('[data-testid="threespeak-handle-input"]').type('alice');
    cy.get('[data-testid="threespeak-password-input"]').type('5K-posting-key');
    cy.get('[data-testid="threespeak-connect-button"]').click();
    cy.wait('@threespeakConnect');

    cy.contains('Alice').scrollIntoView().should('be.visible');
  });

  it('mostra erro quando a credencial é inválida, sem vazar a posting key', () => {
    cy.intercept('POST', '/api/threespeak-connect', {
      statusCode: 422,
      body: { success: false, error: 'Invalid Hive username or posting key.', code: 'THREESPEAK_CREDENTIAL_REJECTED' },
    }).as('threespeakConnectFail');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    missingNetwork('3Speak').click();
    cy.get('[role="dialog"]').should('be.visible');

    cy.get('[data-testid="threespeak-handle-input"]').type('alice');
    cy.get('[data-testid="threespeak-password-input"]').type('5K-chave-errada');
    cy.get('[data-testid="threespeak-connect-button"]').click();
    cy.wait('@threespeakConnectFail');

    cy.get('[data-testid="threespeak-connect-error"]').should('be.visible');
    cy.get('[data-testid="threespeak-connect-error"]').should('contain', 'rejeitou');
    cy.get('[data-testid="threespeak-password-input"]').should('have.value', '');
  });

  it('avisa que a Hive não respondeu, sem culpar a posting key', () => {
    cy.intercept('POST', '/api/threespeak-connect', {
      statusCode: 502,
      body: { success: false, error: 'Could not reach Hive right now.', code: 'THREESPEAK_UNAVAILABLE' },
    }).as('threespeakConnectUnavailable');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    missingNetwork('3Speak').click();
    cy.get('[data-testid="threespeak-handle-input"]').type('alice');
    cy.get('[data-testid="threespeak-password-input"]').type('5K-posting-key');
    cy.get('[data-testid="threespeak-connect-button"]').click();
    cy.wait('@threespeakConnectUnavailable');

    cy.get('[data-testid="threespeak-connect-error"]').should('contain', 'Não foi possível falar com a Hive agora');
  });
});

export {};
