import { mockPersonaWithoutNetworks } from '../support/persona-network';

function confirmUrl(state: string): string {
  return `/accounts/connect/confirm?state=${state}&provider=Instagram`;
}

function pendingBody(accounts: Array<{ providerAccountId: string; accountName: string | null }>) {
  return { success: true, provider: 'instagram', displayName: 'Instagram', accounts };
}

describe('Confirmação de conexão — UI', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    mockPersonaWithoutNetworks();

    cy.intercept('GET', '**/auth/v1/user*', {
      statusCode: 200,
      body: { id: 'user-1', user_metadata: { name: 'Cypress', avatar_url: '' } },
    }).as('getSession');
  });

  it('mostra a conta pendente pelo nome e salva ao confirmar', () => {
    cy.intercept('GET', '**/api/account/connect/confirm?state=pending-confirm*', {
      statusCode: 200,
      body: pendingBody([{ providerAccountId: 'ig-1', accountName: 'alice' }]),
    }).as('getPending');
    cy.intercept('POST', '**/api/account/connect/confirm', {
      statusCode: 200,
      body: { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] },
    }).as('confirmPending');

    cy.visit(confirmUrl('pending-confirm'));
    cy.wait('@getPending');

    cy.contains('h1', 'Confirme sua conta do Instagram').should('be.visible');
    cy.contains('alice').should('be.visible');

    cy.contains('button', 'Confirmar e conectar').click();
    cy.wait('@confirmPending');

    cy.contains('Conta conectada. Você já pode fechar esta janela.').should('be.visible');
  });

  it('descarta a conta ao cancelar e não salva nada', () => {
    cy.intercept('GET', '**/api/account/connect/confirm?state=pending-cancel*', {
      statusCode: 200,
      body: pendingBody([{ providerAccountId: 'ig-1', accountName: 'alice' }]),
    }).as('getPending');
    cy.intercept('POST', '**/api/account/connect/confirm', {
      statusCode: 200,
      body: { success: true, cancelled: true },
    }).as('cancelPending');

    cy.visit(confirmUrl('pending-cancel'));
    cy.wait('@getPending');

    cy.contains('button', 'Cancelar').click();
    cy.wait('@cancelPending');

    cy.contains('Conexão cancelada. Nada foi salvo.').should('be.visible');
  });

  it('mostra o estado expirado quando a confirmação já não existe', () => {
    cy.intercept('GET', '**/api/account/connect/confirm?state=pending-expired*', {
      statusCode: 410,
      body: { success: false, code: 'OAUTH_CONFIRMATION_EXPIRED' },
    }).as('getPending');

    cy.visit(confirmUrl('pending-expired'));
    cy.wait('@getPending');

    cy.contains('Esta confirmação expirou. Comece a conectar de novo nas suas contas.').should('be.visible');
  });

  it('mostra o id da conta quando ela não tem nome', () => {
    cy.intercept('GET', '**/api/account/connect/confirm?state=pending-unnamed*', {
      statusCode: 200,
      body: pendingBody([{ providerAccountId: 'ig-9', accountName: null }]),
    }).as('getPending');

    cy.visit(confirmUrl('pending-unnamed'));
    cy.wait('@getPending');

    cy.contains('ig-9').should('be.visible');
  });

  it('mostra a falha quando a leitura da confirmação falha', () => {
    cy.intercept('GET', '**/api/account/connect/confirm?state=pending-failure*', {
      statusCode: 500,
      body: { success: false },
    }).as('getPending');

    cy.visit(confirmUrl('pending-failure'));
    cy.wait('@getPending');

    cy.contains('Não foi possível salvar esta conta. Tente novamente.').should('be.visible');
  });

  it('mostra o estado expirado sem buscar nada quando o state falta', () => {
    cy.visit('/accounts/connect/confirm?provider=Instagram');

    cy.contains('Esta confirmação expirou. Comece a conectar de novo nas suas contas.').should('be.visible');
  });
});
