import { missingNetwork, mockPersonaWithoutNetworks, otherAccounts } from '../support/persona-network';

describe('Accounts — UI', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    mockPersonaWithoutNetworks();

    cy.intercept('GET', '**/auth/v1/user*', {
      statusCode: 200,
      body: { id: 'user-1', user_metadata: { name: 'Cypress', avatar_url: '' } },
    }).as('getSession');
  });

  it('oferece à persona cada rede que falta e deixa o Kick nas outras contas', () => {
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    }).as('getAccounts');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    cy.contains('Faltam 17 redes').should('be.visible');
    cy.get('[data-testid="persona-missing-networks"] button').should('have.length', 17);
    otherAccounts().find('button[aria-label="Conectar uma conta"]').should('have.length', 1);
  });

  it('mostra o badge de RC a regenerar numa conta 3Speak pausada', () => {
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: {
        authenticated: true,
        accounts: [
          {
            provider: '3speak',
            recordId: 'acc-3s-1',
            providerAccountId: 'projeto-europa',
            accountName: 'Projeto Europa',
            connectedAt: 1_700_000_000_000,
            lastUsed: 1_700_000_000_000,
            pausedReason: 'rc_quota',
          },
        ],
        message: 'ok',
      },
    }).as('getAccounts');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    cy.get('[data-testid="account-notice"]')
      .scrollIntoView()
      .should('be.visible')
      .and('contain.text', 'Pausado — RC a regenerar, retoma sozinho');
  });

  it('conecta um site WordPress pelo diálogo de Application Password', () => {
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    }).as('getAccounts');
    cy.intercept('POST', '/api/wordpress-connect', {
      statusCode: 200,
      body: {
        success: true,
        accountId: 'row-1',
        providerAccountId: 'https://example.com/blog:7',
        siteUrl: 'https://example.com/blog',
        home: 'https://example.com',
        siteName: 'Meu Blog',
        username: 'alice',
      },
    }).as('connectWordpress');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    missingNetwork('WordPress').click();
    cy.contains('h2', 'Conectar WordPress').should('be.visible');
    cy.get('[data-testid="wordpress-connect-button"]').should('be.disabled');
    cy.get('[data-testid="wordpress-site-url-input"]').type('https://example.com/blog');
    cy.get('[data-testid="wordpress-username-input"]').type('alice');
    cy.get('[data-testid="wordpress-password-input"]').type('abcd efgh ijkl');
    cy.get('[data-testid="wordpress-connect-button"]').should('be.enabled').click();
    cy.wait('@connectWordpress');
    cy.contains('h2', 'Conectar WordPress').should('not.exist');
  });

  it('renderiza lista de contas conectadas com botão + Conectar outra', () => {
    const accounts = [
      {
        recordId: 'acc-yt-1',
        channelId: 'ch-alpha',
        channelName: 'Canal Alpha',
        email: 'alpha@example.com',
        connectedAt: 1_700_000_000_000,
        lastUsed: 1_700_000_000_000,
        provider: 'youtube',
      },
      {
        recordId: 'acc-ig-1',
        igUserId: 'ig-456',
        username: 'meu.perfil',
        connectedAt: 1_700_000_000_000,
        lastUsed: 1_700_000_000_000,
        provider: 'instagram',
      },
    ];

    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts, message: 'ok' },
    }).as('getAccounts');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    cy.contains('Canal Alpha').should('be.visible');
    cy.contains('@meu.perfil').should('be.visible');
    cy.get('button[aria-label="+ Conectar outra conta"]').first().scrollIntoView().should('be.visible');
  });

  it('exibe erro quando o start do OAuth do YouTube falha', () => {
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    }).as('getAccounts');

    cy.intercept('GET', '/api/google-oauth/start', {
      statusCode: 500,
      body: { success: false },
    }).as('googleStart');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    missingNetwork('YouTube').click();
    cy.contains('Não foi possível iniciar o OAuth.').should('be.visible');
  });

  it('abre o formulário Bluesky em um dialog e conecta a conta', () => {
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    }).as('getAccounts');
    cy.intercept('POST', '/api/bluesky-connect', {
      statusCode: 200,
      body: { success: true },
    }).as('connectBluesky');

    cy.visit('/accounts');
    cy.wait('@getAccounts');
    missingNetwork('Bluesky').click();
    cy.get('[role=dialog]').should('be.visible');
    cy.get('[data-testid=bluesky-handle-input]').type('meu.bsky.social');
    cy.get('[data-testid=bluesky-password-input]').type('xxxx-xxxx-xxxx');
    cy.get('[data-testid=bluesky-connect-button]').click();
    cy.wait('@connectBluesky');
    cy.get('[role=dialog]').should('not.exist');
  });

  it('lista a conta conectada e oferece apenas a ação de desconectar', () => {
    const accounts = [
      {
        recordId: 'acc-yt-1',
        channelId: 'ch-alpha',
        channelName: 'Canal Alpha',
        email: 'alpha@example.com',
        connectedAt: 1_700_000_000_000,
        lastUsed: 1_700_000_000_000,
        provider: 'youtube',
      },
    ];

    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts, message: 'ok' },
    }).as('getAccounts');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    cy.get('[data-testid=account-card]').should('have.length', 1);
    cy.contains('Canal Alpha').should('be.visible');

    cy.get('[data-testid=account-card-select]').should('not.exist');
    cy.get('[data-testid=youtube-disconnect-button]').should('be.visible');
  });

  it('mostra as contas sem uma ação de remoção que só recarrega a lista', () => {
    const accounts = [
      {
        recordId: 'acc-yt-1',
        channelId: 'ch-alpha',
        channelName: 'Canal Alpha',
        email: 'alpha@example.com',
        connectedAt: 1_700_000_000_000,
        lastUsed: 1_700_000_000_000,
        provider: 'youtube',
      },
      {
        recordId: 'acc-ig-1',
        igUserId: 'ig-456',
        username: 'meu.perfil',
        connectedAt: 1_700_000_000_000,
        lastUsed: 1_700_000_000_000,
        provider: 'instagram',
      },
    ];

    cy.intercept('GET', '/api/account', (req) => {
      req.reply({
        statusCode: 200,
        body: { authenticated: true, accounts, message: 'ok' },
      });
    }).as('getAccounts');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    cy.contains('Canal Alpha').should('be.visible');
    cy.contains('@meu.perfil').should('be.visible');
    cy.get('[data-testid=account-card-remove]').should('not.exist');
  });

  it('abre um popup de confirmação antes de desconectar; cancelar mantém o card', () => {
    const accounts = [
      {
        recordId: 'acc-yt-1',
        channelId: 'ch-alpha',
        channelName: 'Canal Alpha',
        email: 'alpha@example.com',
        connectedAt: 1_700_000_000_000,
        lastUsed: 1_700_000_000_000,
        provider: 'youtube',
      },
    ];

    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts, message: 'ok' },
    }).as('getAccounts');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    cy.get('[data-testid=youtube-disconnect-button]').first().click();
    cy.get('[data-testid=confirm-dialog]').should('be.visible');
    cy.contains('[data-testid=confirm-dialog-detail]', 'Canal Alpha').should('be.visible');
    cy.get('[data-testid=confirm-dialog-cancel]').click();
    cy.get('[data-testid=confirm-dialog]').should('not.exist');
    cy.contains('Canal Alpha').should('be.visible');
  });

  it('mantém todas as contas do mesmo tamanho com erro, pausa ou nome longo', () => {
    const connected = { connectedAt: 1_700_000_000_000, lastUsed: 1_700_000_000_000 };
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: {
        authenticated: true,
        message: 'ok',
        accounts: [
          { provider: 'youtube', recordId: 'r1', channelId: 'c1', channelName: 'Curto', ...connected },
          { provider: 'linkedin', recordId: 'r2', providerAccountId: 'l1', accountName: 'Um nome de empresa gigante '.repeat(5), status: 'error', ...connected },
          { provider: '3speak', recordId: 'r3', providerAccountId: 's1', accountName: 'Projeto Europa', pausedReason: 'rc_quota', ...connected },
        ],
      },
    }).as('getAccounts');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    cy.get('[data-testid=account-card]').should('have.length', 3).then(($cards) => {
      const sizes = [...$cards].map((card) => `${card.offsetWidth}x${card.offsetHeight}`);
      expect(new Set(sizes).size).to.equal(1);
    });
  });

  it('mantém os painéis utilizáveis sem rolagem horizontal no celular', () => {
    cy.viewport(390, 844);
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: { authenticated: true, accounts: [], message: 'ok' },
    }).as('getAccounts');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    missingNetwork('YouTube').should('be.visible');
    otherAccounts().should('be.visible');
    cy.window().then((browserWindow) => {
      expect(browserWindow.document.documentElement.scrollWidth).to.be.at.most(browserWindow.innerWidth);
    });
  });

  it('mostra LinkedIn e Threads e o erro quando a desconexão é recusada', () => {
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: {
        authenticated: true,
        message: 'ok',
        accounts: [
          {
            provider: 'youtube',
            recordId: 'acc-yt-1',
            channelId: 'ch-alpha',
            channelName: 'Canal Alpha',
            email: 'alpha@example.com',
            connectedAt: 1_700_000_000_000,
            lastUsed: 1_700_000_000_000,
          },
          {
            provider: 'linkedin',
            recordId: 'li-member',
            providerAccountId: 'member-1',
            accountName: 'Ada Lovelace',
            accountMetadata: { kind: 'member', name: 'Ada Lovelace' },
            connectedAt: 1_700_000_000_000,
            lastUsed: 1_700_000_000_000,
          },
          {
            provider: 'linkedin',
            recordId: 'li-org',
            providerAccountId: 'urn:li:organization:9',
            accountName: 'Acme',
            accountMetadata: { kind: 'organization', name: 'Acme' },
            connectedAt: 1_700_000_000_000,
            lastUsed: 1_700_000_000_000,
          },
          {
            provider: 'threads',
            recordId: 'th-1',
            providerAccountId: '42',
            accountName: 'ana.threads',
            connectedAt: 1_700_000_000_000,
            lastUsed: 1_700_000_000_000,
          },
        ],
      },
    }).as('getAccounts');
    cy.intercept('DELETE', '/api/account*', {
      statusCode: 200,
      body: { success: false },
    }).as('disconnectAccount');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    otherAccounts().contains('section', 'LinkedIn').scrollIntoView().within(() => {
      cy.contains('[data-testid=account-card]', 'Ada Lovelace').should('exist');
      cy.contains('[data-testid=account-card]', 'Acme').should('exist');
    });
    otherAccounts().contains('section', 'LinkedIn').then(($section) => {
      expect($section.text()).to.not.contain('Perfil');
      expect($section.text()).to.not.contain('Página');
    });
    otherAccounts().contains('section', 'Threads').scrollIntoView().within(() => {
      cy.contains('[data-testid=account-card]', 'ana.threads').should('exist');
    });

    cy.get('[data-testid=youtube-disconnect-button]').scrollIntoView().click();
    cy.get('[data-testid=confirm-dialog]').should('be.visible');
    cy.get('[data-testid=confirm-dialog-confirm]').click();
    cy.wait('@disconnectAccount');
    cy.get('[data-testid=disconnect-error]')
      .should('be.visible')
      .and('contain', 'Não foi possível desconectar a conta');
  });

  it('mostra o estado de erro na conta partida: só Voltar a ligar, sem lixo', () => {
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: {
        authenticated: true,
        message: 'ok',
        accounts: [
          {
            provider: 'youtube',
            recordId: 'acc-yt-broken',
            channelId: 'ch-broken',
            channelName: 'Canal Partido',
            email: 'partido@example.com',
            connectedAt: 1_700_000_000_000,
            lastUsed: 1_700_000_000_000,
            status: 'error',
            statusReason: 'unauthorized',
          },
          {
            provider: 'instagram',
            recordId: 'acc-ig-ok',
            igUserId: 'ig-456',
            username: 'meu.perfil',
            connectedAt: 1_700_000_000_000,
            lastUsed: 1_700_000_000_000,
            status: 'ok',
          },
        ],
      },
    }).as('getAccounts');

    cy.visit('/accounts');
    cy.wait('@getAccounts');

    cy.contains('Canal Partido').should('be.visible');
    cy.contains('[data-testid=account-issues]', 'o YouTube recusou o acesso').should('be.visible');
    cy.get('[data-testid=youtube-reconnect-button]').should('be.visible');
    cy.get('[data-testid=youtube-disconnect-button]').should('not.exist');
    cy.contains('1 conta com problema').should('be.visible');
    cy.get('[data-testid=instagram-disconnect-button]').should('be.visible');
  });
  it('cria a pasta do Pinterest sem sair do app quando a conta não tem nenhuma', () => {
    cy.intercept('GET', '/api/account', {
      statusCode: 200,
      body: {
        authenticated: true,
        accounts: [
          {
            provider: 'pinterest',
            recordId: 'acc-pin-1',
            providerAccountId: 'pin-1',
            accountName: 'projeto_europa',
            connectedAt: 1_700_000_000_000,
            lastUsed: 1_700_000_000_000,
            status: 'ok',
          },
        ],
        message: 'ok',
      },
    }).as('getAccounts');
    cy.intercept('GET', '/api/pinterest/boards*', {
      statusCode: 200,
      body: { success: true, boards: [] },
    }).as('getBoards');
    cy.intercept('POST', '/api/pinterest/boards', {
      statusCode: 201,
      body: { success: true, board: { id: 'b9', name: 'projeto_europa' } },
    }).as('createBoard');

    cy.visit('/accounts');
    cy.wait('@getAccounts');
    cy.contains('button', 'Escolher pasta').scrollIntoView().click();
    cy.wait('@getBoards');
    cy.get('[data-testid="pinterest-no-boards"]').should('be.visible');
    cy.get('[data-testid="pinterest-board-name"]').should('have.value', 'projeto_europa');
    cy.screenshotForUiCoverage('pinterest-create-board-dialog');
    cy.contains('button', 'Criar pasta').click();
    cy.wait('@createBoard').its('request.body').should('deep.equal', { accountId: 'pin-1', name: 'projeto_europa' });
    cy.get('[role="dialog"]').should('not.exist');
  });
});

export {};
