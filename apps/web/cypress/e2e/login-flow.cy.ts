describe('Login (UI)', () => {
  it('pede uma estrela no GitHub só na primeira visita', () => {
    cy.visit('/login');
    cy.contains('[role="dialog"]', 'Curtiu o Post Engineer?').should('be.visible');
    cy.contains('button', 'Agora não').click();
    cy.get('[role="dialog"]').should('not.exist');
    cy.reload();
    cy.contains('button', 'Continuar com GitHub').should('be.visible');
    cy.get('[role="dialog"]').should('not.exist');
  });

  it('renderiza título, subtítulo e botão de login GitHub', () => {
    cy.visit('/login', { onBeforeLoad: (win) => win.localStorage.setItem('github-star-prompt-seen', '1') });
    cy.contains('h2', 'Bem-vindo de volta').should('be.visible');
    cy.contains('p', 'Conecte suas contas e continue agendando e publicando').should('be.visible');
    cy.contains('button', 'Continuar com GitHub').should('be.visible');
  });

  it('aplicação de login é responsiva (layout centrado)', () => {
    cy.viewport(375, 667);
    cy.visit('/login', { onBeforeLoad: (win) => win.localStorage.setItem('github-star-prompt-seen', '1') });
    cy.contains('button', 'Continuar com GitHub').should('be.visible');
  });
});
export {};
