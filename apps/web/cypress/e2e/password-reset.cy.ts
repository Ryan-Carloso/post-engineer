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
      .its('request.body')
      .should('deep.equal', { password: 'new-secret-1' });
    cy.location('pathname').should('eq', '/');
  });
});

export {};
