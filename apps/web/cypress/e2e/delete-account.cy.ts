const MOBILE_VIEWPORT: [number, number] = [390, 844];
const DELETE_ROUTE = '/api/account/delete';

function interceptShellData(): void {
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: { authenticated: true, accounts: [], message: 'ok' },
  });
  cy.intercept('GET', '/api/schedule', { statusCode: 200, body: { success: true, schedules: [] } });
  cy.intercept('GET', '/api/schedule/status**', {
    statusCode: 200,
    body: { success: true, upcoming: [], recent: [] },
  });
}

function openDialog(): void {
  cy.visit('/account');
  cy.get('[data-testid=delete-account-open]').scrollIntoView().click();
  cy.get('[data-testid=delete-account-dialog]').should('be.visible');
}

function typeAccountEmail(): void {
  cy.env(['e2eTestEmail']).then(({ e2eTestEmail }) => {
    cy.get('[data-testid=delete-account-email]').type(String(e2eTestEmail), { log: false });
  });
}

describe('Delete account', () => {
  beforeEach(() => {
    cy.viewport(...MOBILE_VIEWPORT);
    cy.loginE2EUser();
    interceptShellData();
    cy.intercept('POST', DELETE_ROUTE, { statusCode: 500, body: { success: false } }).as('deleteAccount');
  });

  it('needs the account email and closes without a request', () => {
    openDialog();

    cy.get('[data-testid=delete-account-confirm]').should('be.disabled');
    cy.get('[data-testid=delete-account-email]').type('someone-else@example.com');
    cy.get('[data-testid=delete-account-confirm]').should('be.disabled');
    cy.get('[data-testid=delete-account-dialog]').contains('button', 'Cancelar').click();
    cy.get('[data-testid=delete-account-dialog]').should('not.exist');
    cy.get('@deleteAccount.all').should('have.length', 0);
  });

  it('asks again about posts scheduled on a network, then deletes and lands on /login', () => {
    cy.intercept('POST', DELETE_ROUTE, (request) => {
      if (request.body.leaveScheduledOnNetworks === true) {
        request.reply({ statusCode: 200, body: { success: true, status: 'deleted' } });
        return;
      }
      request.reply({
        statusCode: 409,
        body: { success: false, code: 'ACCOUNT_DELETE_SCHEDULED_ON_NETWORKS', networks: ['YouTube'] },
      });
    }).as('deleteAccount');
    cy.intercept('POST', '**/auth/v1/logout*', { statusCode: 204 });
    openDialog();
    typeAccountEmail();

    cy.get('[data-testid=delete-account-confirm]').should('be.enabled').click();
    cy.get('[data-testid=delete-account-problem]').should('contain', 'YouTube');
    cy.get('[data-testid=delete-account-confirm]').should('contain', 'Apagar mesmo assim').click();
    cy.wait('@deleteAccount');
    cy.location('pathname').should('eq', '/login');
  });

  it('sends an old session to sign in again', () => {
    cy.intercept('POST', DELETE_ROUTE, {
      statusCode: 403,
      body: { success: false, code: 'RECENT_SIGN_IN_REQUIRED' },
    }).as('deleteAccount');
    cy.intercept('POST', '**/auth/v1/logout*', { statusCode: 204 });
    openDialog();
    typeAccountEmail();

    cy.get('[data-testid=delete-account-confirm]').click();
    cy.wait('@deleteAccount');
    cy.get('[data-testid=delete-account-sign-in]').click();
    cy.location().should((location) => {
      expect(location.pathname).to.eq('/login');
      expect(location.search).to.eq('?next=/account');
    });
  });
});

export {};
