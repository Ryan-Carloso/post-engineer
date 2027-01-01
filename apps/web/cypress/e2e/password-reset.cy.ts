describe('Password reset — UI', () => {
  it('requests a reset email from the login email form', () => {
    cy.intercept('POST', '/api/auth/reset-password', {
      statusCode: 200,
      body: { success: true },
    }).as('resetRequest');

    cy.visit('/login');
    cy.get('details summary').click();
    cy.contains('button', 'Esqueceu sua senha?').click();
    cy.contains('Digite seu email').should('be.visible');
    cy.get('input[type="email"]').type('ada@example.com');
    cy.contains('button', 'Enviar link de redefinição').click();

    cy.wait('@resetRequest')
      .its('request.body')
      .should('deep.equal', { email: 'ada@example.com' });
    cy.contains('Confira seu email').should('be.visible');
  });

  it('shows the expired state on /reset-password without a recovery session', () => {
    cy.visit('/reset-password');
    cy.contains('Este link de redefinição não é mais válido').should('be.visible');
    cy.contains('a', 'Voltar para o login').should('have.attr', 'href', '/login');
  });
});

describe('Password reset — signed in', () => {
  beforeEach(() => {
    cy.loginE2EUser();
  });

  it('redirects /login to the dashboard', () => {
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    });
    cy.intercept('GET', '/api/schedule/status**', {
      statusCode: 200,
      body: { success: true, upcoming: [], recent: [] },
    });

    cy.visit('/login');
    cy.location('pathname').should('eq', '/');
  });

  it('sets a new password from /reset-password', () => {
    cy.intercept('PUT', '**/auth/v1/user', {
      statusCode: 200,
      body: {},
    }).as('updateUser');
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    });
    cy.intercept('GET', '/api/schedule/status**', {
      statusCode: 200,
      body: { success: true, upcoming: [], recent: [] },
    });

    cy.visit('/reset-password');
    cy.contains('h1', 'Criar uma nova senha').should('be.visible');
    cy.get('input[type="password"]').first().type('new-secret-1');
    cy.get('input[type="password"]').last().type('different-1');
    cy.contains('button', 'Salvar nova senha').click();
    cy.contains('As senhas não coincidem.').should('be.visible');

    cy.get('input[type="password"]').last().clear().type('new-secret-1');
    cy.contains('button', 'Salvar nova senha').click();
    cy.wait('@updateUser')
      .its('request.body.password')
      .should('eq', 'new-secret-1');
    cy.location('pathname').should('eq', '/');
  });

  it('asks for the emailed code and offers the revoke again after it failed', () => {
    let saves = 0;
    cy.intercept('PUT', '**/auth/v1/user', (request) => {
      saves += 1;
      if (saves > 1) {
        request.reply({ statusCode: 200, body: {} });
        return;
      }
      request.reply({ statusCode: 400, body: { code: 'reauthentication_needed', error_code: 'reauthentication_needed', msg: 'x' } });
    }).as('updateUser');
    cy.intercept('GET', '**/auth/v1/reauthenticate', { statusCode: 200, body: {} }).as('sendCode');
    cy.intercept('POST', '/api/account/revoke-access', { statusCode: 500, body: {} }).as('revokeAccess');

    cy.visit('/reset-password');
    cy.get('input[type="password"]').first().type('new-secret-1');
    cy.get('input[type="password"]').last().type('new-secret-1');
    cy.get('input[type="checkbox"]').check();
    cy.contains('button', 'Salvar nova senha').click();
    cy.wait('@sendCode');
    cy.get('input[autocomplete="one-time-code"]').type('123456');
    cy.contains('button', 'Salvar nova senha').click();
    cy.wait('@revokeAccess');
    cy.contains('A nova senha foi salva').should('be.visible');
    cy.contains('button', 'Continuar sem revogar').should('be.visible');
  });
});

export {};
