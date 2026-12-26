import { missingNetwork, mockPersonaWithoutNetworks } from '../support/persona-network';

const ADMIN_URL = 'https://blog.exemplo.com/ghost';
const ADMIN_KEY = '0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const REJECTIONS: Array<[string, string]> = [
  ['GHOST_INVALID_ADMIN_URL', 'Informe uma URL de Admin do Ghost válida com HTTPS (por exemplo https://blog.exemplo.com/ghost).'],
  ['GHOST_INVALID_API_KEY', 'A chave da Admin API do Ghost deve ser id:secret (24 caracteres hex, dois-pontos e depois 64 caracteres hex).'],
  ['GHOST_CREDENTIAL_REJECTED', 'O Ghost recusou a chave da Admin API. Gere uma chave nova em Configurações → Integrações e tente de novo.'],
  ['GHOST_ACCESS_FORBIDDEN', 'Esta integração do Ghost não tem permissão para gerenciar posts.'],
  ['GHOST_SITE_NOT_FOUND', 'A Admin API do Ghost não foi encontrada nessa URL. Confira o endereço e inclua /ghost em instalações em subdiretório.'],
  ['GHOST_INVALID_RESPONSE', 'Essa URL respondeu com uma página web em vez da Admin API do Ghost. Use a URL da Admin API com /ghost.'],
  ['GHOST_URL_NOT_ALLOWED', 'Esse endereço do Ghost não é um endereço HTTPS público.'],
  ['GHOST_UNAVAILABLE', 'Não foi possível alcançar o Ghost agora. Confira a URL e tente de novo.'],
  ['GHOST_UNKNOWN', 'Não foi possível conectar o Ghost. Confira a URL de Admin e a chave da Admin API e tente de novo.'],
];

describe('Ghost — conectar conta na página de contas', () => {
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
    missingNetwork('Ghost').click();
    cy.get('[role="dialog"]').should('be.visible');
  }

  it('exibe o guia de configuração e o formulário de conexão Ghost', () => {
    openConnectDialog();

    cy.contains('Como configurar').should('be.visible');
    cy.contains('Adicionar integração custom').should('be.visible');
    cy.contains('Copie a chave da Admin API').should('be.visible');
    cy.contains('Use a URL de Admin do seu site').should('be.visible');
    cy.get('[data-testid="ghost-handle-input"]').should('be.visible');
    cy.get('[data-testid="ghost-password-input"]').should('be.visible');
    cy.get('[data-testid="ghost-connect-button"]').should('be.disabled');
  });

  it('mostra a mensagem localizada de cada código de erro e limpa a chave', () => {
    let code = REJECTIONS[0][0];
    cy.intercept('POST', '/api/ghost-connect', (req) => {
      req.reply({ statusCode: 422, body: { success: false, error: 'rejected', code } });
    }).as('ghostConnect');

    openConnectDialog();
    cy.get('[data-testid="ghost-handle-input"]').type(ADMIN_URL);

    for (const [nextCode, message] of REJECTIONS) {
      cy.then(() => {
        code = nextCode;
      });
      cy.get('[data-testid="ghost-password-input"]').type(ADMIN_KEY, { log: false });
      cy.get('[data-testid="ghost-connect-button"]').click();
      cy.wait('@ghostConnect');
      cy.get('[data-testid="ghost-connect-error"]').should('be.visible').and('contain', message);
      cy.get('[data-testid="ghost-password-input"]').should('have.value', '');
      cy.get('[data-testid="ghost-handle-input"]').should('have.value', ADMIN_URL);
    }
  });

  it('conecta com sucesso e fecha o dialog', () => {
    cy.intercept('POST', '/api/ghost-connect', {
      statusCode: 200,
      body: { success: true, accountId: 'row-ghost-1' },
    }).as('ghostConnect');

    openConnectDialog();
    cy.get('[data-testid="ghost-handle-input"]').type(ADMIN_URL);
    cy.get('[data-testid="ghost-password-input"]').type(ADMIN_KEY, { log: false });
    cy.get('[data-testid="ghost-connect-button"]').click();
    cy.wait('@ghostConnect');

    cy.get('[role="dialog"]').should('not.exist');
  });
});

export {};
