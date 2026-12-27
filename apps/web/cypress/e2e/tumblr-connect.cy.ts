import { mockPersonaWithoutNetworks } from '../support/persona-network';

describe('Tumblr — conectar blog na página de contas', () => {
  const blogs = [
    {
      blogIdentifier: 'blog-uuid-1',
      blogName: 'alpha',
      blogTitle: 'Alpha Blog',
      blogUrl: 'https://alpha.tumblr.com',
      profilePictureUrl: null,
    },
    {
      blogIdentifier: 'blog-uuid-2',
      blogName: 'beta',
      blogTitle: null,
      blogUrl: null,
      profilePictureUrl: null,
    },
  ];

  beforeEach(() => {
    cy.loginE2EUser();
    mockPersonaWithoutNetworks();
  });

  it('oferece o Tumblr à persona que ainda não tem um blog', () => {
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    }).as('getAccounts');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    cy.get('button[aria-label="Adicionar Tumblr a Ana"]').scrollIntoView().should('be.visible').and('not.be.disabled');
  });

  it('escolhe o segundo blog e confirma a conexão', () => {
    cy.intercept('GET', '/api/tumblr-connect/blogs*', {
      statusCode: 200,
      body: { success: true, blogs },
    }).as('getBlogs');
    cy.intercept('POST', '/api/tumblr-connect/select', {
      statusCode: 200,
      body: { success: true, account: { provider: 'tumblr', blogName: 'beta' } },
    }).as('selectBlog');

    cy.visit('/accounts/connect/tumblr?state=state-1&flow=flow-1');
    cy.wait('@getBlogs');

    cy.contains('Escolha seu blog do Tumblr').should('be.visible');
    cy.contains('Alpha Blog').should('be.visible');
    cy.get('input[name="tumblr-blog"][value="blog-uuid-1"]').should('be.checked');
    cy.get('input[name="tumblr-blog"][value="blog-uuid-2"]').check();
    cy.get('input[name="tumblr-blog"][value="blog-uuid-2"]').should('be.checked');

    cy.window().then((win) => {
      cy.stub(win, 'close').as('windowClose');
    });
    cy.contains('button', 'Conectar blog').click();
    cy.wait('@selectBlog').its('request.body').should('deep.equal', {
      state: 'state-1',
      blogIdentifier: 'blog-uuid-2',
    });

    cy.contains('Blog conectado. Você já pode fechar esta janela.').should('be.visible');
    cy.get('@windowClose').should('have.been.calledOnce');
    cy.window().then((win) => {
      const mirrored = win.localStorage.getItem('post-engineer.oauth-popup-result');
      expect(mirrored).to.contain('tumblr-oauth-success');
      expect(mirrored).to.contain('flow-1');
    });
  });

  it('mostra seleção expirada sem state e com state expirado', () => {
    cy.visit('/accounts/connect/tumblr');
    cy.contains('Esta seleção de blog expirou.').should('be.visible');
    cy.contains('a', 'Conectar o Tumblr novamente').should('have.attr', 'href', '/accounts');

    cy.intercept('GET', '/api/tumblr-connect/blogs*', {
      statusCode: 410,
      body: { success: false, code: 'TUMBLR_BLOG_SELECTION_EXPIRED' },
    }).as('getBlogsExpired');

    cy.visit('/accounts/connect/tumblr?state=state-velho');
    cy.wait('@getBlogsExpired');
    cy.contains('Esta seleção de blog expirou.').should('be.visible');
  });

  it('mostra erro quando os blogs não carregam', () => {
    cy.intercept('GET', '/api/tumblr-connect/blogs*', { forceNetworkError: true }).as('getBlogsFail');

    cy.visit('/accounts/connect/tumblr?state=state-1');
    cy.wait('@getBlogsFail');

    cy.contains('Não foi possível conectar o blog selecionado. Tente novamente.').should('be.visible');
    cy.contains('button', 'Fechar').should('be.visible');
  });

  it('mostra blog indisponível quando a seleção é recusada', () => {
    cy.intercept('GET', '/api/tumblr-connect/blogs*', {
      statusCode: 200,
      body: { success: true, blogs },
    }).as('getBlogs');
    cy.intercept('POST', '/api/tumblr-connect/select', {
      statusCode: 422,
      body: { success: false, code: 'TUMBLR_BLOG_NOT_AVAILABLE' },
    }).as('selectBlogFail');

    cy.visit('/accounts/connect/tumblr?state=state-1');
    cy.wait('@getBlogs');
    cy.contains('button', 'Conectar blog').click();
    cy.wait('@selectBlogFail');

    cy.contains('Este blog não está disponível para esta conexão. Escolha outro blog.').should('be.visible');
  });
});

export {};
