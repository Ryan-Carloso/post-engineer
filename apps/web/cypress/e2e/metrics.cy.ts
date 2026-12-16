const PERSONA_ID = '11111111-2222-4333-8444-555555555555';

const RESULTS_PATH = `/personas/${PERSONA_ID}/resultados`;

const PUBLISHED_AT = '2026-10-20T12:00:00Z';

const ROWS = [
  {
    postId: 'post-1', personaId: PERSONA_ID, provider: 'youtube', accountId: 'UC1',
    externalId: 'video-1', publishedAt: PUBLISHED_AT, views: 1200, likes: 90,
    comments: 12, saves: 4, collectedAt: '2026-10-21T12:00:00Z', ageHours: 72,
    analyticsViews: 1000, engagedViews: 641, stayedToWatchPct: 64.1, averageViewDurationSeconds: 21.4,
    averageViewPercentage: 78.2, contentType: 'SHORTS', analyticsStatus: 'ok', provisional: true,
  },
  {
    postId: 'post-2', personaId: null, provider: 'youtube', accountId: 'UC1',
    externalId: 'video-2', publishedAt: PUBLISHED_AT, views: 300, likes: 10,
    comments: 1, saves: 0, collectedAt: '2026-10-21T12:00:00Z', ageHours: 72,
    analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
    averageViewPercentage: null, contentType: null, analyticsStatus: null, provisional: false,
  },
  {
    postId: 'post-3', personaId: PERSONA_ID, provider: 'youtube', accountId: 'UC1',
    externalId: 'video-3', publishedAt: PUBLISHED_AT, views: null, likes: null,
    comments: null, saves: null, collectedAt: '2026-10-21T12:00:00Z', ageHours: 72,
    analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
    averageViewPercentage: null, contentType: null, analyticsStatus: null, provisional: false,
  },
];

function interceptShell(): void {
  cy.intercept('GET', '/api/account', {
    statusCode: 200,
    body: {
      authenticated: true,
      accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'UC1', channelName: 'Canal Um' }],
      message: 'ok',
    },
  });


  cy.intercept('GET', '/api/persona/list', {
    statusCode: 200,
    body: { authenticated: true, personas: [{ id: PERSONA_ID, name: 'Alpha' }] },
  });
}

function last24hPayload(rows: unknown[] = [], extras: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    success: true,
    totals: { views: 0, engagement: 0, videos: rows.length, measurements: rows.length },
    skipped: { noBaseline: 0, stale: 0 },
    counterResets: 0,
    truncated: false,
    asOf: null,
    ...extras,
    rows,
  };
}

function interceptMetrics(body: unknown, statusCode = 200): void {
  cy.intercept('GET', /\/api\/metrics\?/, { statusCode, body }).as('getMetrics');
}

function interceptLast24h(body: unknown, statusCode = 200): void {
  cy.intercept('GET', '/api/metrics/last-24h**', { statusCode, body }).as('getLast24h');
}

function openFirstDay(): void {
  cy.contains('button', 'Primeiros 3d').click();
  cy.wait('@getMetrics');
}

function rowOnDay(publishedAt: string, views: number, likes: number): Record<string, unknown> {
  return {
    ...ROWS[0],
    postId: `post-${publishedAt}`,
    externalId: `video-${publishedAt}`,
    publishedAt,
    views,
    likes,
    comments: 0,
    saves: 0,
    analyticsViews: null,
    engagedViews: null,
    stayedToWatchPct: null,
    averageViewDurationSeconds: null,
    averageViewPercentage: null,
    contentType: null,
    analyticsStatus: null,
    provisional: false,
  };
}

describe('metrics dashboard', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    interceptShell();
    interceptLast24h(last24hPayload());
  });

  it('renders totals and rows sorted by views; filters through the Sheet and clears', () => {
    interceptMetrics({ success: true, truncated: true, rows: ROWS, live: [] });
    cy.visit(RESULTS_PATH);
    openFirstDay();

    cy.get('[data-testid="persona-metrics"]').should('be.visible');
    cy.contains('Medições').scrollIntoView().should('be.visible');
    cy.contains('Uma por vídeo por rede').scrollIntoView().should('be.visible');
    cy.contains('1.500').scrollIntoView().should('be.visible');
    cy.contains('117').scrollIntoView().should('be.visible');
    cy.get('.recharts-wrapper').should('exist');
    cy.contains('button', 'Lista').click();
    cy.get('.recharts-wrapper').should('not.exist');
    cy.contains('p', '1.200').scrollIntoView().should('be.visible');
    cy.contains('YouTube · 21 de out. de 2026').scrollIntoView().should('be.visible');
    cy.contains('Mostrando só as').scrollIntoView().should('be.visible');
    cy.contains('n/d').scrollIntoView().should('be.visible');

    cy.contains('button', '7d').click();
    cy.wait('@getMetrics');
    cy.contains('button', '28d').click();
    cy.wait('@getMetrics').its('request.url').should('include', 'window=28d');

    cy.contains('button', 'Filtros').click();
    cy.get('button[aria-label="Rede"]').click();
    cy.get('[role="option"]').contains('Instagram').click();
    cy.contains('button', 'Aplicar filtros').click();
    cy.wait('@getMetrics').its('request.url').should('include', 'provider=instagram');
    cy.contains('button', 'Limpar filtros').click();
    cy.contains('button', 'Limpar filtros').should('not.exist');
  });

  it('shows the three charts in the chart view; clicking a top bar scrolls to its row', () => {
    interceptMetrics({ success: true, truncated: true, rows: ROWS, live: [] });
    cy.visit(RESULTS_PATH);
    openFirstDay();

    cy.get('.recharts-wrapper').should('have.length', 4);
    cy.contains('Ao longo do tempo').scrollIntoView().should('be.visible');
    cy.contains('Distribuição de views').scrollIntoView().should('be.visible');
    cy.contains('Vídeos mais vistos').scrollIntoView().should('be.visible');
    cy.contains('Views × taxa de engajamento').scrollIntoView().should('be.visible');
    cy.contains('Mediana por dia da semana e horário de publicação').scrollIntoView().should('be.visible');
    cy.contains('Os gráficos cobrem só as').scrollIntoView().should('be.visible');
    cy.contains('1 vídeo sem dados de views').scrollIntoView().should('be.visible');
    cy.get('.recharts-wrapper').should('have.length', 4);
    cy.get('.recharts-wrapper').eq(2).find('.recharts-bar-rectangle').first().click();
    cy.contains('p', '1.200').scrollIntoView().should('be.visible');
    cy.contains('button', 'Lista').should('have.attr', 'data-state', 'active');
    cy.window().then((win) => {
      expect(win.localStorage.getItem('metrics-view-mode')).to.not.equal('list');
    });
    cy.contains('button', 'Gráficos').click();
    cy.get('.recharts-wrapper').should('have.length', 4);
  });

  it('shows YouTube retention on a row and the reconnect prompt for an old token', () => {
    interceptMetrics({
      success: true,
      truncated: false,
      rows: [ROWS[0], { ...ROWS[1], analyticsStatus: 'scope_missing' }],
    });
    cy.visit(RESULTS_PATH);
    openFirstDay();
    cy.contains('button', 'Lista').click();
    cy.contains('641 views engajadas').scrollIntoView().should('be.visible');
    cy.contains('Ficaram para assistir (derivado: views engajadas / views)').scrollIntoView().should('be.visible');
    cy.contains('64,1%').scrollIntoView().should('be.visible');
    cy.contains('Provisório').scrollIntoView().should('be.visible');
    cy.contains('Reconecte o YouTube para ativar as estatísticas de retenção').scrollIntoView().should('be.visible');
    cy.contains('a', 'Ir para Redes').should('have.attr', 'href', '/accounts');
  });

  it('opens the retention curve of a long-form video on demand', () => {
    interceptMetrics({
      success: true,
      truncated: false,
      rows: [{ ...ROWS[0], contentType: 'VIDEO_ON_DEMAND', analyticsStatus: 'ok', provisional: false }],
    });
    cy.intercept('GET', '/api/metrics/retention-curve**', {
      statusCode: 200,
      body: {
        success: true,
        provisional: false,
        points: [
          { ratio: 0, audienceWatchRatio: 1, relativeRetentionPerformance: 0.8 },
          { ratio: 0.5, audienceWatchRatio: 0.7, relativeRetentionPerformance: 0.9 },
          { ratio: 1, audienceWatchRatio: 0.4, relativeRetentionPerformance: null },
        ],
        drop: { atRatio: 0, atSeconds: 0, fromWatch: 1, toWatch: 0.7, phase: 'opening' },
      },
    }).as('getCurve');

    cy.visit(RESULTS_PATH);
    openFirstDay();
    cy.contains('button', 'Lista').click();
    cy.get('.recharts-wrapper').should('have.length', 0);
    cy.get('@getCurve.all').should('have.length', 0);
    cy.contains('button', 'Curva de retenção').scrollIntoView().click();
    cy.wait('@getCurve');
    cy.get('.recharts-wrapper').should('have.length', 1);
    cy.get('.recharts-wrapper').last().trigger('mousemove', { clientX: 200, clientY: 90 });
    cy.contains('Público assistindo:').scrollIntoView().should('be.visible');
    cy.get('.recharts-reference-line').should('have.length', 1);
    cy.contains('Maior queda em 0:00 (abertura): de 100% para 70% do público assistindo.').scrollIntoView().should('be.visible');
    cy.contains('button', 'Esconder curva de retenção').click();
    cy.get('.recharts-wrapper').should('have.length', 0);
  });

  it('draws a sparkline and a trend hint when posts span three publish days', () => {
    interceptMetrics({
      success: true,
      truncated: false,
      rows: [
        rowOnDay('2026-10-18T15:00:00Z', 10, 100),
        rowOnDay('2026-10-19T15:00:00Z', 40, 20),
        rowOnDay('2026-10-20T15:00:00Z', 200, 10),
      ],
    });
    cy.visit(RESULTS_PATH);
    openFirstDay();

    cy.contains('p', 'Medições').parent().within(() => {
      cy.get('svg[aria-hidden="true"]').find('path').should('have.length', 2);
      cy.contains('Estável entre os dias de publicação').scrollIntoView().should('be.visible');
      cy.contains('Uma por vídeo por rede').should('not.exist');
      cy.contains('p', '3').scrollIntoView().should('be.visible');
    });
    cy.contains('p', 'Total de views').parent().within(() => {
      cy.get('svg[aria-hidden="true"]').find('path').should('have.length', 2);
      cy.contains('Em alta entre os dias de publicação').scrollIntoView().should('be.visible');
      cy.contains('p', '250').scrollIntoView().should('be.visible');
    });
    cy.contains('p', 'Total de engajamento').parent().within(() => {
      cy.get('svg[aria-hidden="true"]').find('path').should('have.length', 2);
      cy.contains('Em queda entre os dias de publicação').scrollIntoView().should('be.visible');
      cy.contains('Curtidas + comentários + salvamentos').should('not.exist');
      cy.contains('p', '130').scrollIntoView().should('be.visible');
    });
  });

  it('shows the empty state when nothing was measured', () => {
    interceptMetrics({ success: true, truncated: false, rows: [], live: [] });
    cy.visit(RESULTS_PATH);
    openFirstDay();
    cy.contains('button', 'Lista').click();
    cy.contains('Nenhum vídeo medido ainda').scrollIntoView().should('be.visible');
  });

  it('shows the error state and recovers on retry', () => {
    let fail = true;
    cy.intercept('GET', /\/api\/metrics\?/, (req) => {
      if (fail) {
        req.reply({ statusCode: 500, body: { success: false, error: 'boom' } });
      } else {
        req.reply({ statusCode: 200, body: { success: true, truncated: false, rows: ROWS, live: [] } });
      }
    }).as('getMetricsFlaky');

    cy.visit(RESULTS_PATH);
    cy.contains('button', 'Primeiros 3d').click();
    cy.contains('button', 'Lista').click();
    cy.contains('Não foi possível carregar as métricas', { timeout: 15_000 }).scrollIntoView().should('be.visible');

    cy.then(() => {
      fail = false;
    });
    cy.get('[data-testid="metrics-retry"]').should('be.visible').click();
    cy.wait('@getMetricsFlaky');
    cy.contains('Medições').scrollIntoView().should('be.visible');
    cy.contains('p', '1.200').scrollIntoView().should('be.visible');
  });
});

function gainRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    postId: 'post-young',
    personaId: PERSONA_ID,
    provider: 'youtube',
    accountId: 'UC1',
    externalId: 'video-young',
    publishedAt: '2026-12-07T12:00:00.000Z',
    views: 42,
    likes: 3,
    comments: 1,
    saves: 0,
    baseline: 'lifetime',
    collectedAt: '2026-12-07T15:00:00.000Z',
    baselineCollectedAt: null,
    ...overrides,
  };
}

describe('last YouTube day', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    interceptShell();
  });

  it('shows today\'s total and an older video\'s gain, with both counters', () => {
    interceptLast24h(last24hPayload([
      gainRow(),
      gainRow({
        postId: 'post-old',
        externalId: 'video-old',
        publishedAt: '2026-12-04T12:00:00.000Z',
        views: 5,
        likes: 1,
        comments: 0,
        saves: 0,
        baseline: 'reading',
        baselineCollectedAt: '2026-12-06T15:00:00.000Z',
      }),
    ], { asOf: '2026-12-07T15:00:00.000Z' }));
    cy.visit(RESULTS_PATH);
    cy.wait('@getLast24h');

    cy.get('[data-testid="persona-metrics"]').should('exist');
    cy.contains('button', 'Último dia (YouTube)').should('have.attr', 'data-state', 'active');
    cy.contains('Só YouTube').scrollIntoView().should('be.visible');
    cy.contains('não é o que rolou').should('not.exist');
    cy.contains('Vídeos únicos').scrollIntoView().should('be.visible');
    cy.contains('Vídeos distintos').scrollIntoView().should('be.visible');
    cy.contains('Medições').scrollIntoView().should('be.visible');
    cy.contains('Uma por vídeo por rede').scrollIntoView().should('be.visible');
    cy.contains('Total até agora').scrollIntoView().should('be.visible');
    cy.contains('[data-testid="persona-metrics"] p', '42').scrollIntoView().should('be.visible');
    cy.contains('Último dia do YouTube').scrollIntoView().should('be.visible');
    cy.contains('[data-testid="persona-metrics"] p', '5').scrollIntoView().should('be.visible');
    cy.contains('[data-testid="persona-metrics"] p', '47').scrollIntoView().should('be.visible');
    cy.contains('[data-testid="persona-metrics"] p', '2').scrollIntoView().should('be.visible');
  });

  it('shows the empty, truncated and unreported states without painting an unknown zero', () => {
    interceptLast24h(last24hPayload());
    cy.visit(RESULTS_PATH);
    cy.wait('@getLast24h');
    cy.contains('Nenhum dia do YouTube ainda').scrollIntoView().should('be.visible');
    cy.contains('Vídeos únicos').should('not.exist');

    interceptLast24h(last24hPayload([
      gainRow({ views: null, likes: null, comments: null, saves: null, baseline: 'reading' }),
    ], { truncated: true, asOf: '2026-12-07T15:00:00.000Z' }));
    cy.reload();
    cy.wait('@getLast24h');
    cy.contains('n/d').scrollIntoView().should('be.visible');
    cy.contains('Lista parcial: a leitura atingiu o limite').scrollIntoView().should('be.visible');
    cy.contains('não informaram todos os números').scrollIntoView().should('be.visible');
    cy.contains('[data-testid="persona-metrics"] p', /^0$/).should('not.exist');
  });

  it('keeps all four period tabs inside the card on a phone', () => {
    cy.viewport(390, 844);
    interceptLast24h(last24hPayload([gainRow()]));
    cy.visit(RESULTS_PATH);
    cy.wait('@getLast24h');

    cy.contains('[role="tab"]', 'Primeiros 28d').scrollIntoView().should(($tab) => {
      const card = $tab.closest('section')[0];
      expect($tab[0].getBoundingClientRect().right).to.be.at.most(card.getBoundingClientRect().right);
    });
  });

  it('leaves the video title at least as wide as the numbers on a phone', () => {
    cy.viewport(390, 844);
    interceptLast24h(last24hPayload([gainRow({ likes: 2, comments: 1, saves: 1, baseline: 'reading' })]));
    cy.visit(RESULTS_PATH);
    cy.wait('@getLast24h');

    cy.contains('[data-testid="persona-metrics"] li', 'salvamentos').scrollIntoView().should(($row) => {
      const [title, numbers] = $row.find('> div').first().children('div').toArray();
      expect(title.getBoundingClientRect().width).to.be.at.least(numbers.getBoundingClientRect().width * 0.9);
    });
  });

  it('shows the load error and recovers on retry', () => {
    let fail = true;
    cy.intercept('GET', '/api/metrics/last-24h**', (req) => {
      if (fail) req.reply({ statusCode: 500, body: { success: false, error: 'boom' } });
      else req.reply({ statusCode: 200, body: last24hPayload([gainRow()]) });
    }).as('getLast24hFlaky');
    cy.visit(RESULTS_PATH);
    cy.contains('Não foi possível carregar as métricas', { timeout: 15_000 }).scrollIntoView().should('be.visible');
    cy.contains('Vídeos únicos').should('not.exist');
    cy.then(() => {
      fail = false;
    });
    cy.get('[data-testid="last-24h-retry"]').should('be.visible').click();
    cy.wait('@getLast24hFlaky');
    cy.contains('[data-testid="persona-metrics"] p', '42').scrollIntoView().should('be.visible');
  });

  it('keeps the persona on the last-day route and adds the network filter', () => {
    interceptLast24h(last24hPayload([gainRow()]));
    cy.visit(RESULTS_PATH);
    cy.wait('@getLast24h').its('request.url').should('include', `persona=${PERSONA_ID}`);

    cy.contains('button', 'Filtros').scrollIntoView().click();
    cy.get('button[aria-label="Rede"]').click();
    cy.get('[role="option"]').contains('Instagram').click();
    cy.contains('button', 'Aplicar filtros').click();
    cy.wait('@getLast24h').its('request.url')
      .should('include', '/api/metrics/last-24h')
      .and('include', 'provider=instagram')
      .and('include', `persona=${PERSONA_ID}`);
  });
});

export {};
